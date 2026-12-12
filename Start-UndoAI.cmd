@echo off
setlocal DisableDelayedExpansion
set "UNDO_TARGET=%~1"
if not defined UNDO_TARGET set /p "UNDO_TARGET=Project folder (full path): "
if not defined UNDO_TARGET exit /b
set "UNDO_APP=%~dp0undoai.cjs"
powershell.exe -NoProfile -Command "$folder=$env:UNDO_TARGET.Trim([char]34); if(Test-Path -LiteralPath $folder -PathType Container){node $env:UNDO_APP $folder 'Project watch' '--open'}else{Write-Error 'Select a project folder'}" 
pause
