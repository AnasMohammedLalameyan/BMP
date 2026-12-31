@echo off
REM ============================================================
REM  ONE-TIME SETUP - do this a single time, on the server PC.
REM  Double-click it, click "Yes" on the Windows prompt, done.
REM  After this, everyone just opens the dashboard normally and
REM  it works as a shared database. You never run this again.
REM ============================================================
cd /d "%~dp0"
title Private Placement - Turn On Sharing
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve-pp.ps1" -Install
