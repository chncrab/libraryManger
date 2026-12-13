@echo off
setlocal
chcp 65001 >nul

pushd "%~dp0desktop"
if errorlevel 1 (
  echo [ERROR] Cannot enter the "desktop" folder next to this script.
  pause
  exit /b 1
)

set "BOOKLIB_NAS_DEV_HTTP=1"
set "ELECTRON_RUN_AS_NODE="
set "VITE_DEV_SERVER_URL="

echo Starting desktop app in local HTTP mode: http://127.0.0.1:18080
call npm.cmd start
set "EXITCODE=%ERRORLEVEL%"

popd

if not "%EXITCODE%"=="0" (
  echo [ERROR] npm start exited with code %EXITCODE%.
  pause
)

exit /b %EXITCODE%
