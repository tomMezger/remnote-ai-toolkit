@echo off
setlocal
"%~dp0node.exe" "%~dp0toolkit.mjs" setup
if errorlevel 1 pause
