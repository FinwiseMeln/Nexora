@echo off
setlocal EnableExtensions
docker container inspect Nexora-Vane >nul 2>&1
if errorlevel 1 (
  docker compose -p nexora-vane -f "%~dp0webui\vane\compose.yaml" stop
) else (
  docker stop Nexora-Vane
)
if errorlevel 1 (
  echo Check Docker Desktop.
  if /i not "%~1"=="--no-browser" pause
  exit /b 1
)
echo Vane stopped. Chats and settings are preserved.
exit /b 0
