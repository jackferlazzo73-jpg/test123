@echo off
rem Runs site-sync.ps1 even when PowerShell scripts are blocked on this PC. Extra options pass through, e.g. site-sync.cmd -NoPush
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0site-sync.ps1" %*
echo.
pause
