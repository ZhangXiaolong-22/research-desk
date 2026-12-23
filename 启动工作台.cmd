@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 24 and reopen this launcher.
  pause
  exit /b 1
)
if not exist node_modules\fastify (
  call npm.cmd ci
  if errorlevel 1 goto failed
)
if not exist dist\index.html (
  call npm.cmd run build
  if errorlevel 1 goto failed
)
if not defined PORT set PORT=4317
node server/launch.js
if errorlevel 1 goto failed
exit /b 0
:failed
echo Unable to start. Please check the message above.
pause
exit /b 1
