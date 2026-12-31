@echo off
REM ============================================================
REM  Turn OFF sharing (run on the server if you ever need to).
REM  Double-click and click "Yes" on the Windows prompt.
REM ============================================================
cd /d "%~dp0"
title Private Placement - Turn Off Sharing
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve-pp.ps1" -Uninstall
