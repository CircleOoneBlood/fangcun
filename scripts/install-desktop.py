#!/usr/bin/env python3
"""Register the already-built local Fangcun app for this Linux user."""
from pathlib import Path
import os
import shutil
import subprocess
import sys

root=Path(__file__).resolve().parents[1]
binary=root/'app/bin/fangcun'
if not binary.is_file():raise SystemExit('Build app/bin/fangcun first')
home=Path.home()
data_home=Path(os.environ.get('XDG_DATA_HOME',str(home/'.local/share')))
applications=data_home/'applications'
applications.mkdir(parents=True,exist_ok=True)
icon_name='com.shuyu.fangcun'
icon_theme=data_home/'icons/hicolor'
for size in (16,24,32,48,64,128,256,512):
    source=root/f'app/src-tauri/icons/{size}x{size}.png'
    destination=icon_theme/f'{size}x{size}/apps/{icon_name}.png'
    destination.parent.mkdir(parents=True,exist_ok=True)
    shutil.copy2(source,destination)
if shutil.which('gtk-update-icon-cache'):
    subprocess.run(['gtk-update-icon-cache','--force','--ignore-theme-index',str(icon_theme)],check=True)
launcher=root/'scripts/launch-desktop.sh'
launcher.chmod(0o755);binary.chmod(0o755)
entry=f'''[Desktop Entry]
Version=1.0
Type=Application
Name=方寸
Name[en]=Fangcun
GenericName=本地学习笔记
Comment=幻灯片、Markdown 与 Python 笔记
Exec="{str(launcher).replace('%','%%')}"
Path={root}
Icon={icon_name}
Terminal=false
Categories=Office;
Keywords=方寸;Fangcun;笔记;Notes;Python;
StartupNotify=true
StartupWMClass=fangcun
'''
installed=applications/'com.shuyu.fangcun.desktop'
installed.write_text(entry);installed.chmod(0o755)
result=subprocess.run(['xdg-user-dir','DESKTOP'],capture_output=True,text=True,check=True)
desktop=Path(result.stdout.strip())
desktop.mkdir(parents=True,exist_ok=True)
shortcut=desktop/'方寸.desktop';shutil.copy2(installed,shortcut)
subprocess.run(['desktop-file-validate',str(installed)],check=True)
subprocess.run(['gio','set',str(shortcut),'metadata::trusted','true'],check=False)
if shutil.which('update-desktop-database'):subprocess.run(['update-desktop-database',str(applications)],check=False)
print(installed);print(shortcut)

subprocess.run([sys.executable,str(root/'scripts/install-cli.py')],check=True)
