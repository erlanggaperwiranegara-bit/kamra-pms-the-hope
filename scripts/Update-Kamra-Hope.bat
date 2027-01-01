@echo off
title Update Kamra PMS - The Hope Heritage (All 5 Modules)
echo =====================================================================
echo   UPDATE OTOMATIS KAMRA PMS - THE HOPE HERITAGE (5 MODUL LENGKAP)
echo   FO 78 Kamar · Keuangan 3-Ply · HK 5 Area · Maintenance · Owner 360
echo =====================================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-hope-windows.ps1"
echo.
pause
