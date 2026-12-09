@echo off
rem Double-click to start Card Grader on this PC and on your phone (same Wi-Fi).
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Lan %*
pause
