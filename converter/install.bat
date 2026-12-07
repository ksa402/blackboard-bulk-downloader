@echo off
chcp 65001 >nul
title Course PDF converter
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Ask
echo.
pause
