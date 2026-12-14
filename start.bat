@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Installing packages, please wait...
  call npm install
)
echo Starting the website. Open http://localhost:3000 in your browser.
call npm start
pause
