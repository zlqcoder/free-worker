@echo off
chcp 65001 >nul
where node.exe >nul 2>nul
if errorlevel 1 (
 echo Node.js 20+ required. Install Node.js LTS from https://nodejs.org/
 pause
 exit /b 1
)
node "%~dp0setup.mjs" %*
set "result=%errorlevel%"
if not "%result%"=="0" echo Setup failed. See README.md
if "%~1"=="--sandbox" exit /b %result%
pause
exit /b %result%
