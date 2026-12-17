@echo off
title Agent Control Center
cd /d "%~dp0"
start "" http://127.0.0.1:4777
node server.js
if errorlevel 1 pause
