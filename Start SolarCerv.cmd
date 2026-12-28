@echo off
title SolarCerv
cd /d "%~dp0"
where node >nul 2>nul || (echo SolarCerv needs Node.js. Install it from https://nodejs.org and try again. & pause & exit /b 1)
node helper\server.js %*
if errorlevel 1 pause
