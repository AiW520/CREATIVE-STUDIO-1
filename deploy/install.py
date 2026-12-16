#!/usr/bin/env python3
"""Upgrade an existing, versioned MUSE systemd installation. Never rewrite .env."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import tempfile
import time
import urllib.request
from urllib.parse import urlsplit

BASE = Path('/opt/muse-studio')
UNIT = Path('/etc/systemd/system/muse-studio.service')
BACKUPS = Path('/opt/muse-deploy-backups')
RELEASE = Path(__file__).resolve().parent.parent
NODE = '/usr/local/bin/node'
SCHEMA = 6


def read_config(path, base):
    # Only inspect simple settings. Leave quoting, comments and all other keys on disk.
    cfg = {}
    for line in path.read_text().splitlines():
        name, _, value = line.partition('=')
        name, value = name.strip(), value.strip()
        if name.startswith('MUSE'):
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                value = value[1:-1]
            cfg[name] = value.strip()
    required = ['MUSE_DATA_DIR', 'MUSE_STATIC_ROOT', 'MUSE_REGISTRATION',
                'MUSE_SECURE_COOKIES', 'MUSE_NEW_API_BASE_URL', 'MUSE_NEW_API_KEY',
                'MUSE_AGENT_MODEL', 'MUSE_VIDEO_MODEL', 'MUSE_IMAGE_CREDITS',
                'MUSE_AGENT_CREDITS', 'MUSE_VIDEO_CREDITS']
    driver = cfg.get('MUSE_STORAGE_DRIVER') or 'local'
    if driver not in ('local', 's3'):
        raise ValueError('MUSE_STORAGE_DRIVER 无效')
    if driver == 's3':
        required.extend(['MUSE_S3_BUCKET', 'MUSE_S3_ACCESS_KEY_ID', 'MUSE_S3_SECRET_ACCESS_KEY', 'MUSE_S3_REGION'])
    provider = cfg.get('MUSE_IMAGE_PROVIDER') or 'tuzi'
    alternatives = []
    if provider == 'tuzi':
        required.append('MUSE_IMAGE_MODEL')
    elif provider == 'muse2':
        for suffix in ('BASE_URL', 'API_KEY'):
            keys = ['MUSE_2_' + suffix, 'MUSE2_' + suffix]
            if not any(cfg.get(key) for key in keys):
                alternatives.append(' 或 '.join(keys))
    else:
        raise ValueError('MUSE_IMAGE_PROVIDER 无效')
    if cfg.get('MUSE2_ENABLED', '').lower() in ('true', '1', 'yes', 'on'):
        required.extend(['MUSE2_BASE_URL', 'MUSE2_API_KEY'])
    dedicated = ['MUSE_IMAGE_TUZI_BASE_URL', 'MUSE_IMAGE_TUZI_API_KEY', 'MUSE_IMAGE_TUZI_MODELS']
    if any(cfg.get(k) for k in dedicated):
        required.extend(dedicated)
        if provider != 'tuzi' or not any(m.strip() for m in cfg.get(dedicated[2], '').split(',')):
            raise ValueError('图片专用网关需要 tuzi 和有效的 MUSE_IMAGE_TUZI_MODELS')
        if cfg.get(dedicated[0], '').rstrip('/') == cfg.get('MUSE_NEW_API_BASE_URL', '').rstrip('/'):
            raise ValueError('图片专用网关地址不能与主网关相同')
    missing = sorted(set(k for k in required if not cfg.get(k))) + alternatives
    if missing:
        raise ValueError('缺少配置 ' + ', '.join(missing))
    for key in ('MUSE_NEW_API_BASE_URL', 'MUSE_IMAGE_TUZI_BASE_URL', 'MUSE2_BASE_URL', 'MUSE_2_BASE_URL', 'MUSE_LEGACY_TUZI_BASE_URL', 'MUSE_GATEWAY_ADMIN_URL'):
        if cfg.get(key):
            try:
                url = urlsplit(cfg[key])
                if (url.scheme not in ('http', 'https') or not url.hostname or url.port == 0
                        or url.username or url.password or url.query or url.fragment or ' ' in url.netloc):
                    raise ValueError()
            except ValueError:
                raise ValueError(key + ' 地址格式无效') from None
    for key, expected in [('MUSE_DATA_DIR', base/'data'), ('MUSE_STATIC_ROOT', base/'current'/'dist')]:
        if Path(cfg[key]) != expected:
            raise ValueError(key + ' 与当前 systemd 部署目录不符，请核对')
    for key in ('MUSE_REGISTRATION', 'MUSE_SECURE_COOKIES'):
        if cfg[key] not in ('true', 'false'):
            raise ValueError(key + ' 必须为 true 或 false')
    for key, minimum, maximum in [('MUSE_API_PORT', 1, 65535), ('MUSE_IMAGE_CREDITS', 1, 1000000),
                                  ('MUSE_AGENT_CREDITS', 1, 1000000), ('MUSE_VIDEO_CREDITS', 1, 1000000)]:
        value = cfg.get(key, '8787')
        if not re.fullmatch('[0-9]+', value) or not minimum <= int(value) <= maximum:
            raise ValueError(key + ' 数值无效')
    return cfg


def release_files(release, modules=None):
    dist = release/'dist'
    html = (dist/'index.html').read_text()
    files = re.findall(r'(?:src|href)="(/assets/[^"]+)"', html)
    if not all(any(item.endswith(ext) for item in files) for ext in ('.js', '.css')):
        raise ValueError('前端入口缺少 JS 或 CSS')
    files += ['/studio/' + name + '.jpg' for name in
              ('night-sky', 'alpine', 'city', 'forest', 'landscape', 'road', 'lake')]
    files += ['/studio/product.svg', '/studio/portrait.svg']
    for name in files:
        target = dist/name[1:]
        if not target.is_file() or not target.stat().st_size:
            raise ValueError('发布包缺少资源 ' + name)
    if not (release/'deploy/muse-studio.service').is_file():
        raise ValueError('发布包缺少服务单元')
    pending, checked = [release/'server.mjs'], set()
    while pending:
        module = pending.pop().resolve()
        if module in checked:
            continue
        checked.add(module)
        source = module.read_text()
        if modules is not None:
            modules.add(module.relative_to(release))
        for relative in re.findall(r"""from\s*['"](\.\.?/[^'"]+\.mjs)['"]""", source):
            pending.append(module.parent/relative)
    return files


def check_database(data, driver=None):
    # With no WAL, a cleanly closed database can be read without creating
    # root-owned sidecars. Never ignore an existing WAL containing newer rows.
    query = '?mode=ro' if (data/'muse.sqlite-wal').exists() else '?mode=ro&immutable=1'
    db = sqlite3.connect((data/'muse.sqlite').as_uri() + query, uri=True)
    try:
        version = db.execute('PRAGMA user_version').fetchone()[0]
        if not 1 <= version <= SCHEMA:
            raise ValueError('数据库版本不兼容')
        if not db.execute('SELECT 1 FROM users LIMIT 1').fetchone():
            raise ValueError('未发现已有账号，请核对升级数据目录')
        if db.execute("SELECT 1 FROM jobs WHERE status IN ('running','queued') LIMIT 1").fetchone():
            raise ValueError('有排队或运行中的任务，请排空队列后重试')
        asset = db.execute("SELECT path, bytes FROM assets WHERE path LIKE 'assets/%' LIMIT 1").fetchone()
        if asset and driver != 's3':
            raise ValueError('已有桶内素材，需要 S3 配置')
        return dict(path=asset[0], bytes=asset[1]) if asset else None
    finally:
        db.close()


def check_space(data, backups):
    # Allow for both a complete backup and a staged restore, even on one volume.
    size = sum(p.stat().st_size for p in data.rglob('*') if p.is_file())
    location = backups if backups.exists() else backups.parent
    if data.is_symlink() or data.stat().st_dev != data.parent.stat().st_dev:
        raise ValueError('数据目录须支持在原位置改名恢复')
    same = data.stat().st_dev == location.stat().st_dev
    if (shutil.disk_usage(location).free < size * (2 if same else 1)
            or shutil.disk_usage(data).free < size):
        raise ValueError('备份及回滚的剩余磁盘空间不足')


def preflight(base, release):
    if release.parent != base/'releases' or not (base/'current').is_symlink():
        raise ValueError('仅支持已有版本目录和 current 软链接的升级')
    old = (base/'current').resolve(strict=True)
    if old == release or not old.is_dir():
        raise ValueError('请使用独立的新版本目录')
    cfg = read_config(base/'.env', base)
    files = release_files(release)
    existing = check_database(base/'data', cfg.get('MUSE_STORAGE_DRIVER'))
    image = 'muse-image' if cfg.get('MUSE_IMAGE_PROVIDER') == 'muse2' else cfg['MUSE_IMAGE_MODEL']
    runtime = subprocess.run([NODE, '--input-type=module', '-e', """
        import {modelCapabilities} from './lib/model-capabilities.mjs';
        import {DatabaseSync} from 'node:sqlite';
        const [major, minor] = process.versions.node.split('.').map(Number);
        if (!DatabaseSync || major < 22 || major === 22 && minor < 13) process.exit(1);
        if (!modelCapabilities(process.argv[1], 'image')) process.exit(2);
        if (!modelCapabilities(process.argv[2], 'video')) process.exit(3);
    """, image, cfg['MUSE_VIDEO_MODEL']], cwd=release)
    if runtime.returncode:
        raise ValueError({2: 'MUSE_IMAGE_MODEL 未定义图片能力', 3: 'MUSE_VIDEO_MODEL 未定义视频能力'}
                         .get(runtime.returncode, '请检查 Node 22.13+、内置 SQLite 及模型模块'))
    if cfg.get('MUSE_STORAGE_DRIVER') == 's3':
        subprocess.run([NODE, '--input-type=module', '-e', '''
            import {createObjectStorage,verifyStorage} from './lib/object-storage.mjs';
            const storage=await createObjectStorage();
            try{await verifyStorage(storage,JSON.parse(process.argv[1]));}
            finally{storage.close();}
        ''', json.dumps(existing)], env={'PATH': os.environ['PATH'], **cfg}, cwd=release, check=True, timeout=35)
    for tool in ('ffmpeg', 'ffprobe'):
        if not shutil.which(cfg.get('MUSE_'+tool.upper()) or tool):
            raise ValueError('找不到 ' + tool)
    host = cfg.get('MUSE_BIND') or '0.0.0.0'
    host = {'0.0.0.0': '127.0.0.1', '::': '::1'}.get(host, host)
    if ':' in host:
        host = '[' + host + ']'
    return old, 'http://' + host + ':' + cfg.get('MUSE_API_PORT', '8787'), files


def systemctl(*args):
    subprocess.run(['systemctl', *args], check=True)


def switch(current, target):
    link = current.with_name('current.next')
    if link.is_symlink():
        link.unlink()
    link.symlink_to(target)
    os.replace(link, current)


def verify(url, release, files):
    for _ in range(40):
        try:
            with urllib.request.urlopen(url + '/healthz', timeout=1) as response:
                status = json.load(response)
            if status.get('status') == 'ok' and status.get('schema') == SCHEMA and status.get('upgrading') is True:
                break
        except (OSError, ValueError):
            pass
        time.sleep(.25)
    else:
        raise RuntimeError('新版本健康检查失败')
    for name in ['/index.html', *files]:
        with urllib.request.urlopen(url + name, timeout=4) as response:
            if response.read() != (release/'dist'/name[1:]).read_bytes():
                raise RuntimeError('静态资源与发布包不一致 ' + name)


def upgrade(base, release, unit, backups, check_only=False):
    # Serialize switches, including upgrades to two different releases.
    lock = os.open(base, os.O_RDONLY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return locked_upgrade(base, release, unit, backups, check_only)
    finally:
        os.close(lock)


def locked_upgrade(base, release, unit, backups, check_only):
    old, url, files = preflight(base, release)
    if not unit.is_file():
        raise ValueError('缺少原服务单元')
    marker = release/'.muse-upgrade'
    if marker.exists() or (old/'.muse-upgrade').exists():
        raise ValueError('存在未完成的升级，请先检查上次升级结果')
    data, current = base/'data', base/'current'
    check_space(data, backups)
    if check_only:
        print('PREFLIGHT OK', release.name)
        return
    backups.mkdir(mode=0o700, parents=True, exist_ok=True)
    backup = Path(tempfile.mkdtemp(prefix=release.name+'-', dir=backups))
    shutil.copy2(base/'.env', backup/'env')
    shutil.copy2(unit, backup/'service')
    (backup/'previous-release').write_text(str(old))
    marker.touch(exist_ok=False)
    switched = False
    unit_written = False
    stopped = False
    try:
        systemctl('stop', 'muse-studio')
        stopped = True
        # Check again after stopping to close the window between preflight and backup.
        check_database(data, read_config(base/'.env', base).get('MUSE_STORAGE_DRIVER'))
        shutil.copytree(data, backup/'data')
        unit_written = True
        shutil.copy2(release/'deploy/muse-studio.service', unit)
        switch(current, release)
        switched = True
        systemctl('daemon-reload')
        systemctl('start', 'muse-studio')
        verify(url, release, files)
        marker.unlink()
    except BaseException:
        # Once the marker is gone the candidate can already accept writes.
        if switched and not marker.exists():
            raise
        if switched or current.resolve() == release:
            systemctl('stop', 'muse-studio')
            failed = base/('data-failed-' + backup.name)
            restored = base/('data-restore-' + backup.name)
            shutil.copytree(backup/'data', restored)
            shutil.chown(restored, user='lichenyi', group='lichenyi')
            for item in restored.rglob('*'):
                shutil.chown(item, user='lichenyi', group='lichenyi')
            data.rename(failed)
            restored.rename(data)
            switch(current, old)
        if unit_written:
            shutil.copy2(backup/'service', unit)
            systemctl('daemon-reload')
        if stopped:
            systemctl('start', 'muse-studio')
        marker.unlink(missing_ok=True)
        raise
    print('DEPLOYED', release.name, 'BACKUP', backup)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true', help='check prerequisites without stopping the service')
    args = parser.parse_args()
    upgrade(BASE, RELEASE, UNIT, BACKUPS, args.check)
