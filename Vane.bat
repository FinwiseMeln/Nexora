@echo off
setlocal EnableExtensions
if not defined VANE_PORT set "VANE_PORT=3030"
docker info >nul 2>&1
if errorlevel 1 goto fail
docker container inspect Nexora-Vane >nul 2>&1
if not errorlevel 1 (
  if /i "%~2"=="install" (
    echo An existing Nexora-Vane container was found. Clean install cancelled to protect its data.
    exit /b 1
  )
  docker start Nexora-Vane >nul
  if errorlevel 1 goto fail
  goto waitOld
)
set "SECRET="
if defined TOKENHARBOR_API_KEY set SECRET=-f "%~dp0webui\vane\tokenharbor.yaml"
set "BUILD="
if /i "%~2"=="install" set "BUILD=--build"
docker compose -p nexora-vane -f "%~dp0webui\vane\compose.yaml" %SECRET% up -d %BUILD% --wait --wait-timeout 150
if errorlevel 1 goto fail
goto ready
:waitOld
set "VANE_PORT=3030"
curl.exe --retry 40 --retry-delay 2 --retry-connrefused -fsS -o nul http://127.0.0.1:3030/api/providers
if errorlevel 1 goto fail
:ready
echo Vane is ready at http://127.0.0.1:%VANE_PORT%/
if /i not "%~1"=="--no-browser" start "" "http://127.0.0.1:%VANE_PORT%/"
exit /b 0
:fail
echo Check Docker Desktop, network access and the messages above.
if /i not "%~1"=="--no-browser" pause
exit /b 1
