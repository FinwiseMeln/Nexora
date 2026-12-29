@echo off
setlocal EnableExtensions
docker compose -p nexora-vane -f "%~dp0webui\vane\compose.yaml" up -d --no-build --pull never --wait --wait-timeout 100 vane
if errorlevel 1 (
  echo Check Docker Desktop and the Vane configuration.
  if /i not "%~1"=="--no-browser" pause
  exit /b 1
)
if /i not "%~1"=="--no-browser" start "" "http://127.0.0.1:3030"
exit /b 0
