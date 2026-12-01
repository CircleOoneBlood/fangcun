@echo off
setlocal
set "root=%~dp0.."
set "python=%root%\runtime\python.exe"
if not exist "%python%" set "python=%root%\.venv\Scripts\python.exe"
if not exist "%python%" (
  echo Fangcun Python runtime not found. 1>&2
  exit /b 1
)
set "PYTHONPATH=%root%\server\src"
set "PYTHONUTF8=1"
"%python%" -m fangcun_server.cli %*
exit /b %errorlevel%
