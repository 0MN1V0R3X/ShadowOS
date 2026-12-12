@echo off
cd /d "%~dp0"
node --env-file-if-exists=.env "%~dp0bin\undoai.cjs" hub
if errorlevel 1 pause
