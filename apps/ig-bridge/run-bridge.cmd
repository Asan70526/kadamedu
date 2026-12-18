@echo off
rem KADAMEDU ig-bridge: keeps the Instagram bridge running, restarts it after a crash.
cd /d "%~dp0"
if not exist logs mkdir logs
set "PY=%~dp0.venv\Scripts\python.exe"
set "PYTHONIOENCODING=utf-8"
:loop
for %%A in (logs\bridge.log) do if %%~zA GTR 5000000 move /y logs\bridge.log logs\bridge.old.log >nul
echo %date% %time% starting>> logs\bridge.log
"%PY%" -u bridge.py >> logs\bridge.log 2>&1
echo %date% %time% exited with %errorlevel%, restarting in 10 s>> logs\bridge.log
ping -n 11 127.0.0.1 >nul
goto loop
