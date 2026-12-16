"""Package only the verified runtime files. Never copy the working directory."""
import gzip
import hashlib
from pathlib import Path
import tarfile
import tempfile
import subprocess

from install import RELEASE, release_files


def package(root, output):
    modules = set()
    resources = release_files(root, modules)
    files = modules | {Path('lib/migrate-assets-to-s3.mjs'), Path('deploy/install.py'), Path('deploy/muse-studio.service'),
                       Path('dist/index.html')} | {Path('dist')/name[1:] for name in resources}
    # Fail if a future dynamic chunk or public asset needs adding to the manifest.
    for path in (root/'dist').rglob('*'):
        if path.is_file() and path.relative_to(root) not in files and path.name != '.DS_Store':
            raise ValueError('发布清单未包含 ' + str(path.relative_to(root)))
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as work:
        # Include the S3 SDK in the offline runtime without copying node_modules.
        bundled = Path(work)/'object-storage.mjs'
        subprocess.run([str(root/'node_modules/.bin/esbuild'), 'lib/object-storage.mjs',
                        '--platform=node', '--target=node22', '--format=esm', '--bundle',
                        '--external:./db.mjs', '--minify',
                        '--banner:js=import {createRequire as makeRequire} from "node:module"; const require=makeRequire(import.meta.url);',
                        '--outfile='+str(bundled)], cwd=root, check=True)
        archive = Path(work)/'release.tar.gz'
        with gzip.GzipFile(archive, 'wb', mtime=0) as stream, tarfile.open(fileobj=stream, mode='w') as tar:
            for name in sorted(files):
                source = bundled if name.as_posix() == 'lib/object-storage.mjs' else root/name
                if not source.is_file() or source.resolve() != source:
                    raise ValueError('发布文件必须是普通文件 ' + str(name))
                info = tarfile.TarInfo(name.as_posix())
                info.size = source.stat().st_size
                info.mode = 0o644
                with source.open('rb') as file:
                    tar.addfile(info, file)
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        target = output/('muse-studio-' + digest[:12] + '.tar.gz')
        archive.replace(target)
        target.with_suffix('.gz.sha256').write_text(digest + '  ' + target.name + '\n')
        print('Packaged', len(files), 'files:', target)
        return target


if __name__ == '__main__':
    package(RELEASE, RELEASE/'data/verification')
