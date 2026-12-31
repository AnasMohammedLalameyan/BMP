@echo off
REM ============================================================
REM  Private Placement Compliance Management System
REM  Shared-server launcher — run on ONE always-on PC (the office server).
REM
REM  Just double-click this file. The FIRST time, click "Yes" on the
REM  Windows permission prompt (one-time, so other PCs can connect).
REM  After that, it's a plain double-click.
REM
REM  This window then shows the exact address for the team to open,
REM  e.g.  http://192.168.20.2:8123/
REM ============================================================
cd /d "%~dp0"
title Private Placement - Shared Server
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve-pp.ps1" -Bind + -Port 8123 -OpenBrowser
echo.
echo Server stopped.
pause
