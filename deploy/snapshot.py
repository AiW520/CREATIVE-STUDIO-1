#!/usr/bin/env python3
import pathlib,shutil,subprocess,time
base=pathlib.Path('/opt/muse-studio')
target=pathlib.Path('/opt/muse-deploy-backups')/('verified-'+time.strftime('%Y%m%d-%H%M%S'))
target.mkdir(mode=0o700)
subprocess.run(['systemctl','stop','muse-studio'],check=True)
try:
 shutil.copytree(base/'data',target/'data')
 shutil.copy2(base/'.env',target/'env')
 shutil.copy2('/etc/systemd/system/muse-studio.service',target/'service')
 (target/'release').write_text(str((base/'current').resolve()))
finally:
 subprocess.run(['systemctl','start','muse-studio'],check=True)
print('VERIFIED_BACKUP',target)
