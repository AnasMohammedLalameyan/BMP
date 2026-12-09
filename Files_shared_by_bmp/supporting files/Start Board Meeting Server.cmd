@echo off
REM ============================================================
REM  Board Meeting Management System - shared server launcher
REM  Run this on ONE always-on PC (e.g. the office server).
REM  First time: right-click this file -> "Run as administrator"
REM  (so Windows lets other PCs connect). After that, double-click.
REM  Everyone else opens:  http://<this-PC-IP>:8787/
REM  Find this PC's IP with the `ipconfig` command.
REM ============================================================
cd /d "%~dp0"
echo Starting the Board Meeting shared server...
echo Leave this window open. Close it to stop the server.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve-bm.ps1" -Bind + -Port 8787
echo.
echo Server stopped. If it failed to start, run this file as Administrator
echo (right-click -> Run as administrator), then try again.
pause
