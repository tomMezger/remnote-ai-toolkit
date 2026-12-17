@echo off
setlocal
"%~dp0node.exe" "%~dp0toolkit.mjs" start
if errorlevel 1 pause
