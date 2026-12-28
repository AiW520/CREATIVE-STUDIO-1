"""Offline upgrade rehearsal using real Node, production assets and a temporary SQLite DB."""
import json
import os
from pathlib import Path
import shutil
import socket
import sqlite3
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import install
import package_release


class UpgradeTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.base = Path(work.name).resolve()
        self.release = self.base/'releases'/'candidate'
        self.old = self.base/'releases'/'previous'
        self.old.mkdir(parents=True)
        self.current = self.base/'current'
        self.current.symlink_to(self.old)
        self.unit = self.base/'old.service'
        self.unit.write_text('old unit')
        self.backups = self.base/'backups'
        self.data = self.base/'data'
        self.data.mkdir()
        (self.data/'assets').mkdir()
        (self.data/'assets'/'test.bin').write_bytes(b'local media')
        for name in ('lib', 'dist'):
            shutil.copytree(install.RELEASE/name, self.release/name)
        (self.release/'deploy').mkdir()
        for name in ('server.mjs', 'deploy/muse-studio.service'):
            shutil.copy2(install.RELEASE/name, self.release/name)
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            port = listener.getsockname()[1]
        self.url = 'http://127.0.0.1:' + str(port)
        self.config = dict(MUSE_API_PORT=str(port), MUSE_BIND='127.0.0.1',
                           MUSE_REGISTRATION='false', MUSE_SECURE_COOKIES='true',
                           MUSE_IMAGE_CREDITS='17', MUSE_AGENT_CREDITS='4', MUSE_VIDEO_CREDITS='90',
                           MUSE_DATA_DIR=str(self.data), MUSE_STATIC_ROOT=str(self.current/'dist'),
                           MUSE_AGENT_MODEL='custom-agent', MUSE_IMAGE_MODEL='gpt-image-2',
                           MUSE_VIDEO_MODEL='MiniMax-H3', MUSE_NEW_API_KEY='offline-fixture',
                           MUSE_NEW_API_BASE_URL='http://127.0.0.1:1')
        self.env_path = self.base/'.env'
        self.original = '# keep comments\n' + ''.join(k+'='+v+'\n' for k, v in self.config.items())
        self.env_path.write_text(self.original)
        self.node = shutil.which('node')
        subprocess.run([self.node, '--input-type=module', '-e', """
            import {openStore} from './lib/db.mjs';
            const db=openStore(process.argv[1]);
            const user=db.createUser('demo','unused','admin',180);
            const project=db.get('SELECT id FROM projects').id;
            db.run('INSERT INTO canvases VALUES(?,?,?,?,?,?,?)','c',user.id,project,'old','{"nodes":[],"edges":[]}',7,'2026-12-13');
            const [job]=db.enqueue(user.id,[{kind:'image',model:'legacy',projectId:project,cost:12,prompt:'offline',params:{}}],'test','test');
            db.run("UPDATE jobs SET status='uncertain' WHERE id=?",job.id);
            db.db.exec('DROP TRIGGER canvas_snapshot_create; DROP TRIGGER canvas_snapshot_update; DROP TABLE canvas_revisions; DROP TABLE canvas_tool_audit; DROP INDEX canvas_jobs; DROP INDEX workflow_node; ALTER TABLE jobs DROP COLUMN provider; ALTER TABLE jobs DROP COLUMN provider_endpoint; PRAGMA user_version=2;');
            db.db.close();
        """, str(self.data)], cwd=self.release, check=True)
        self.calls = []
        self.server = None
        self.addCleanup(self.stop_server)
        for target, replacement in [('install.systemctl', self.systemctl), ('install.NODE', self.node),
                                    ('install.shutil.chown', lambda *a, **kw: None)]:
            mock = patch(target, replacement)
            mock.start()
            self.addCleanup(mock.stop)

    def test_dedicated_image_gateway_requires_complete_distinct_configuration(self):
        url = 'MUSE_IMAGE_TUZI_BASE_URL=http://127.0.0.1:13210/\n'
        models = 'MUSE_IMAGE_TUZI_MODELS=gpt-image-2\n'
        token = 'MUSE_IMAGE_TUZI_API_KEY=isolated-fixture\n'
        for extra in (url + models, url + token, token + models,
                      token + models + 'MUSE_IMAGE_TUZI_BASE_URL=http://127.0.0.1:1/\n'):
            self.env_path.write_text(self.original + extra)
            with self.assertRaises(ValueError):
                install.read_config(self.env_path, self.base)
        self.env_path.write_text(self.original + url + models + token)
        self.assertEqual(install.read_config(self.env_path, self.base)['MUSE_IMAGE_TUZI_MODELS'], 'gpt-image-2')

    def stop_server(self):
        if self.server:
            self.server.terminate()
            self.server.wait(timeout=6)
            self.server = None

    def systemctl(self, action, *args):
        self.calls.append(action)
        if action == 'stop':
            self.stop_server()
        if action == 'start' and self.current.resolve() == self.release:
            self.server = subprocess.Popen([self.node, 'server.mjs'], cwd=self.current,
                                           env={'PATH': os.environ['PATH'], **self.config},
                                           stdout=subprocess.DEVNULL)

    def upgrade(self, check_only=False):
        install.upgrade(self.base, self.release, self.unit, self.backups, check_only)

    def assert_data(self, schema):
        db = sqlite3.connect(self.data/'muse.sqlite')
        try:
            def one(sql):
                return db.execute(sql).fetchone()
            self.assertEqual(one('PRAGMA integrity_check'), ('ok',))
            self.assertIsNone(one('PRAGMA foreign_key_check'))
            self.assertEqual(one('PRAGMA user_version'), (schema,))
            self.assertEqual(one('SELECT credits,held FROM users'), (180, 12))
            self.assertEqual(one('SELECT count(*) FROM ledger'), (2,))
            self.assertEqual(one('SELECT version FROM canvases'), (7,))
            self.assertEqual(one('SELECT status FROM jobs'), ('uncertain',))
            if schema == install.SCHEMA:
                self.assertEqual(one('SELECT provider,provider_endpoint FROM jobs'), ('tuzi', 'legacy'))
                self.assertEqual(one('SELECT version FROM canvas_revisions'), (7,))
        finally:
            db.close()
        self.assertEqual((self.data/'assets'/'test.bin').read_bytes(), b'local media')
        self.assertEqual(self.env_path.read_text(), self.original)

    def test_preflight(self):
        self.upgrade(check_only=True)
        self.assert_data(2)
        self.assertEqual(self.current.resolve(), self.old)
        self.assertFalse(self.backups.exists())
        self.assertFalse(self.calls)

    def test_storage_config_required_before_switch(self):
        self.env_path.write_text(self.original + 'MUSE_STORAGE_DRIVER=s3\n')
        with self.assertRaisesRegex(ValueError, 'MUSE_S3_BUCKET'):
            self.upgrade()
        self.env_path.write_text(self.original)
        db = sqlite3.connect(self.data/'muse.sqlite')
        try:
            db.execute("INSERT INTO assets(id,user_id,project_id,name,mime,bytes,sha256,path,created_at) "
                       "SELECT 'a',user_id,id,'test','image/png',42,'hash','assets/a.png','2026' FROM projects LIMIT 1")
            db.commit()
            with self.assertRaisesRegex(ValueError, '已有桶内素材'):
                self.upgrade()
            self.assertEqual(install.check_database(self.data, 's3'), dict(path='assets/a.png', bytes=42))
            self.assertFalse(self.calls)
        finally:
            db.close()

    def test_missing_setting(self):
        self.env_path.write_text(self.original.replace('MUSE_AGENT_MODEL=custom-agent', 'MUSE_AGENT_MODEL=""'))
        with self.assertRaisesRegex(ValueError, 'MUSE_AGENT_MODEL'):
            self.upgrade()
        self.assertFalse(self.calls)

    def test_optional_gateway_admin_link(self):
        for value in ('', 'http://192.168.1.150:3210/console/channel'):
            self.env_path.write_text(self.original + 'MUSE_GATEWAY_ADMIN_URL=' + value + '\n')
            self.upgrade(check_only=True)
        for value in ('javascript:alert(1)', 'https://user:password@example.com',
                      'https://example.com?key=secret', 'https://example.com/#token'):
            self.env_path.write_text(self.original + 'MUSE_GATEWAY_ADMIN_URL=' + value + '\n')
            with self.assertRaisesRegex(ValueError, 'MUSE_GATEWAY_ADMIN_URL'):
                self.upgrade(check_only=True)
        self.assertFalse(self.calls)

    def test_missing_bundle(self):
        (self.release/'dist/studio/portrait.svg').unlink()
        with self.assertRaisesRegex(ValueError, 'portrait.svg'):
            self.upgrade()
        self.assertFalse(self.calls)

    def test_routes_and_model_support(self):
        text = self.original.replace('MUSE_IMAGE_MODEL=gpt-image-2', 'MUSE_IMAGE_PROVIDER=muse2')
        self.env_path.write_text(text)
        with self.assertRaisesRegex(ValueError, 'MUSE_2_BASE_URL'):
            self.upgrade()
        text += 'MUSE_2_BASE_URL=http://localhost:1\nMUSE_2_API_KEY=fixture\n'
        self.env_path.write_text(text)
        self.upgrade(check_only=True)
        self.env_path.write_text(text + 'MUSE2_ENABLED=true\n')
        with self.assertRaisesRegex(ValueError, 'MUSE2_API_KEY'):
            self.upgrade()
        self.env_path.write_text(self.original.replace('MiniMax-H3', 'unsupported'))
        with self.assertRaisesRegex(ValueError, 'MUSE_VIDEO_MODEL'):
            self.upgrade()
        self.env_path.write_text(self.original.replace('http://127.0.0.1:1', 'invalid'))
        with self.assertRaisesRegex(ValueError, 'MUSE_NEW_API_BASE_URL'):
            self.upgrade()
        self.assertFalse(self.calls)

    def test_space_for_rollback(self):
        space = shutil.disk_usage(self.data)._replace(free=(self.data/'muse.sqlite').stat().st_size + 100)
        with patch('install.shutil.disk_usage', return_value=space), self.assertRaisesRegex(ValueError, '空间不足'):
            self.upgrade()
        self.assertFalse(self.calls)
        self.assertFalse(self.backups.exists())

    def test_parallel_upgrade(self):
        lock = os.open(self.base, os.O_RDONLY)
        try:
            install.fcntl.flock(lock, install.fcntl.LOCK_EX)
            with self.assertRaises(BlockingIOError):
                self.upgrade()
        finally:
            os.close(lock)
        self.assertFalse(self.calls)

    def test_queue_changed_after_preflight(self):
        def stop(action, *args):
            self.calls.append(action)
            if action == 'stop':
                db = sqlite3.connect(self.data/'muse.sqlite')
                try:
                    db.execute("UPDATE jobs SET status='queued'")
                    db.commit()
                finally:
                    db.close()

        with patch('install.systemctl', stop), self.assertRaisesRegex(ValueError, '排空'):
            self.upgrade()
        self.assertEqual(self.calls, ['stop', 'start'])
        self.assertEqual(self.current.resolve(), self.old)
        self.assertFalse((self.release/'.muse-upgrade').exists())
        self.assertEqual(self.env_path.read_text(), self.original)

    def test_missing_module(self):
        (self.release/'lib/director.mjs').unlink()
        with self.assertRaisesRegex(FileNotFoundError, 'director.mjs'):
            self.upgrade()
        self.assertFalse(self.calls)

    def test_active_tasks(self):
        db = sqlite3.connect(self.data/'muse.sqlite')
        db.execute("UPDATE jobs SET status='running'")
        db.commit()
        db.close()
        with self.assertRaisesRegex(ValueError, '排空'):
            self.upgrade()
        self.assertFalse(self.calls)

    def test_stop_failure_clears_marker_without_changing_install(self):
        def fail(action, *args):
            self.calls.append(action)
            if action == 'stop':
                raise RuntimeError('systemd stop failed')

        with patch('install.systemctl', fail), self.assertRaisesRegex(RuntimeError, 'stop failed'):
            self.upgrade()
        self.assertEqual(self.current.resolve(), self.old)
        self.assertEqual(self.unit.read_text(), 'old unit')
        self.assertFalse((self.release/'.muse-upgrade').exists())
        self.assertEqual(self.calls, ['stop'])
        self.assert_data(2)

    def test_backup_failure_restarts_old_service(self):
        with patch('install.shutil.copytree', side_effect=OSError('snapshot failed')):
            with self.assertRaisesRegex(OSError, 'snapshot failed'):
                self.upgrade()
        self.assertEqual(self.current.resolve(), self.old)
        self.assertEqual(self.unit.read_text(), 'old unit')
        self.assertFalse((self.release/'.muse-upgrade').exists())
        self.assertEqual(self.calls, ['stop', 'start'])
        self.assert_data(2)

    def test_preflight_reads_uncheckpointed_wal(self):
        connection = sqlite3.connect(self.data/'muse.sqlite')
        connection.execute('PRAGMA journal_mode=WAL')
        connection.execute("UPDATE jobs SET status='queued'")
        connection.commit()
        self.assertTrue((self.data/'muse.sqlite-wal').exists())
        try:
            with self.assertRaisesRegex(ValueError, '排空'):
                install.check_database(self.data)
        finally:
            connection.close()

    def test_success(self):
        self.upgrade()
        self.assertEqual(self.current.resolve(), self.release)
        self.assert_data(install.SCHEMA)
        with urlopen(self.url+'/api/auth/options', timeout=3) as response:
            self.assertFalse(json.load(response)['registration'])
        with urlopen(self.url+'/', timeout=3) as response:
            self.assertEqual(response.headers['Cache-Control'], 'no-cache')
            etag = response.headers['ETag']
        with self.assertRaises(HTTPError) as cached:
            urlopen(Request(self.url+'/', headers={'If-None-Match': etag}), timeout=3)
        self.assertEqual(cached.exception.code, 304)
        with urlopen(Request(self.url+'/studio/night-sky.jpg', method='HEAD'), timeout=3) as response:
            self.assertEqual(response.headers['Content-Type'], 'image/jpeg')
            self.assertEqual(response.read(), b'')
        with urlopen(self.url+install.release_files(self.release)[0], timeout=3) as response:
            self.assertIn('immutable', response.headers['Cache-Control'])

    def test_packaged_upgrade(self):
        output = self.base/'packages'
        archive = package_release.package(install.RELEASE, output)
        unpacked = self.release.with_name('unpacked')
        with tarfile.open(archive, 'r:gz') as tar:
            for entry in tar:
                name = Path(entry.name)
                self.assertTrue(entry.isfile())
                self.assertFalse(name.is_absolute() or '..' in name.parts)
                self.assertTrue(name.parts[0] in ('dist', 'lib') or
                                entry.name in ('server.mjs', 'deploy/install.py', 'deploy/muse-studio.service'))
                path = unpacked/name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(tar.extractfile(entry).read())
        self.release = unpacked
        self.upgrade()
        self.assert_data(install.SCHEMA)
        with urlopen(self.url+'/healthz', timeout=3) as response:
            self.assertEqual(json.load(response), {'status': 'ok', 'schema': install.SCHEMA})

    def test_changed_entrypoint_with_same_tar_metadata(self):
        index = self.release/'dist/index.html'
        os.utime(index, (0, 0))
        self.upgrade()
        with urlopen(self.url+'/', timeout=3) as response:
            previous = response.headers['ETag']
            original = response.read()
        self.stop_server()
        changed = original.replace(b'<title>', b'<TITLE>')
        self.assertNotEqual(original, changed)
        self.assertEqual(len(original), len(changed))
        index.write_bytes(changed)
        os.utime(index, (0, 0))
        marker = self.release/'.muse-upgrade'
        marker.touch()
        self.systemctl('start')
        install.verify(self.url, self.release, install.release_files(self.release))
        marker.unlink()
        with urlopen(Request(self.url+'/', headers={'If-None-Match': previous}), timeout=3) as response:
            self.assertEqual(response.read(), changed)

    def test_rollback(self):
        verify = install.verify

        def fail(*args):
            verify(*args)
            self.assert_data(install.SCHEMA)
            with self.assertRaises(HTTPError) as error:
                urlopen(self.url+'/api/auth/options', timeout=3)
            self.assertEqual(error.exception.code, 503)
            raise RuntimeError('simulated failure')

        with patch('install.verify', fail), self.assertRaisesRegex(RuntimeError, 'simulated failure'):
            self.upgrade()
        self.assertEqual(self.current.resolve(), self.old)
        self.assertEqual(self.unit.read_text(), 'old unit')
        self.assertEqual(self.calls, ['stop', 'daemon-reload', 'start'] * 2)
        self.assert_data(2)
        self.assertEqual(len(list(self.base.glob('data-failed-*'))), 1)
