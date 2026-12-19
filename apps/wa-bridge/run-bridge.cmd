@echo off
rem KADAMEDU wa-bridge: keeps the WhatsApp bridge running, restarts it after a crash.
cd /d "%~dp0"
if not exist logs mkdir logs
set "NODE=node"
if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
:loop
for %%A in (logs\bridge.log) do if %%~zA GTR 5000000 move /y logs\bridge.log logs\bridge.old.log >nul
echo %date% %time% starting>> logs\bridge.log
"%NODE%" src\index.mjs >> logs\bridge.log 2>&1
echo %date% %time% exited with %errorlevel%, restarting in 5 s>> logs\bridge.log
ping -n 6 127.0.0.1 >nul
goto loop
