@echo off
setlocal EnableExtensions
call "%~dp0Vane.bat" "%~1" install
exit /b %errorlevel%
