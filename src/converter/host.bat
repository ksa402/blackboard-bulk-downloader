@echo off
rem Started by the browser. Nothing here may write to the output: it carries the messages.
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0host.ps1"
