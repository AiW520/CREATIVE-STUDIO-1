#!/usr/bin/env python3
"""Run as root on the named MUSE test host after unpacking a versioned release."""
import os, pathlib, shutil, subprocess, time, urllib.request
base=pathlib.Path('/opt/muse-studio')
release=pathlib.Path(__file__).resolve().parent.parent
assert release.parent==base/'releases'
backup=pathlib.Path('/opt/muse-deploy-backups')/(release.name+'-'+time.strftime('%H%M%S'))
backup.mkdir(mode=0o700,parents=True)
current=base/'current'
old=current.resolve()
env_path=base/'.env'
unit=pathlib.Path('/etc/systemd/system/muse-studio.service')
shutil.copy2(env_path,backup/'env')
shutil.copy2(unit,backup/'service')
(backup/'previous-release').write_text(str(old))
subprocess.run(['systemctl','stop','muse-studio'],check=True)
try:
 data=base/'data'
 if data.exists():shutil.copytree(data,backup/'data')
 data.mkdir(mode=0o700,exist_ok=True)
 shutil.chown(data,user='lichenyi',group='lichenyi')
 values={'MUSE_DATA_DIR':str(data),'MUSE_STATIC_ROOT':str(current/'dist'),'MUSE_REGISTRATION':'true','MUSE_SIGNUP_CREDITS':'100','MUSE_SIGNUP_PER_IP_DAY':'5','MUSE_SIGNUP_PER_DAY':'50','MUSE_AGENT_MODEL':'gpt-4o-mini','MUSE_VIDEO_MODEL':'MiniMax-H3','MUSE_IMAGE_MODEL':'gpt-image-1','MUSE_UPSTREAM_TIMEOUT_MS':'240000','MUSE_POLL_DEADLINE_MS':'1200000','MUSE_POLL_INTERVAL_MS':'3000','MUSE_IMAGE_CREDITS':'12','MUSE_AGENT_CREDITS':'2','MUSE_VIDEO_CREDITS':'80','MUSE_SECURE_COOKIES':'false'}
 lines=[line for line in env_path.read_text().splitlines() if line.split('=',1)[0] not in values]
 text='\n'.join(lines+[k+'='+v for k,v in values.items()])+'\n'
 tmp=base/'.env.next'
 fd=os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
 with os.fdopen(fd,'w') as f:f.write(text)
 os.replace(tmp,env_path)
 shutil.copy2(release/'deploy/muse-studio.service',unit)
 next_link=base/'current.next'
 if next_link.is_symlink():next_link.unlink()
 next_link.symlink_to(release)
 os.replace(next_link,current)
 subprocess.run(['systemctl','daemon-reload'],check=True)
 subprocess.run(['systemctl','start','muse-studio'],check=True)
 healthy=False
 for _ in range(40):
  try:
   with urllib.request.urlopen('http://127.0.0.1:8787/healthz',timeout=1) as r:healthy=r.status==200 and b'"schema":2' in r.read()
   if healthy:break
  except Exception:pass
  time.sleep(.25)
 if not healthy:raise RuntimeError('new release health check failed')
 print('DEPLOYED',release.name,'BACKUP',backup)
except Exception:
 subprocess.run(['systemctl','stop','muse-studio'])
 shutil.copy2(backup/'env',env_path)
 shutil.copy2(backup/'service',unit)
 current.unlink()
 current.symlink_to(old)
 subprocess.run(['systemctl','daemon-reload'])
 subprocess.run(['systemctl','start','muse-studio'])
 raise
