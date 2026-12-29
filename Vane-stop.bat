@echo off
setlocal EnableExtensions
docker compose -p nexora-vane -f "%~dp0webui\vane\compose.yaml" stop vane
if errorlevel 1 (
  echo Check Docker Desktop and the Vane configuration.
  if /i not "%~1"=="--no-browser" pause
  exit /b 1
)
echo Vane stopped. Chats and settings are preserved.
exit /b 0
