@echo off
rem Portable Mini: keep all data in the "data" folder next to this file.
title Mini
set "MINI_HOME=%~dp0data"
if not exist "%~dp0mini.exe" goto zipped
mkdir "%MINI_HOME%" 2>nul
(echo.>"%MINI_HOME%\write-test.tmp") 2>nul
if not exist "%MINI_HOME%\write-test.tmp" goto readonly
del "%MINI_HOME%\write-test.tmp" 2>nul
start "" "%~dp0mini.exe" %*
exit /b

:zipped
echo.
echo  Mini is not in this folder yet.
echo.
echo  If you opened the ZIP file, close it, right-click it and choose Extract All.
echo  Then open "Mini (portable)" in the new folder.
echo.
pause
exit /b 1

:readonly
echo.
echo  Mini cannot save anything in this folder:
echo  "%~dp0"
echo.
echo  Move the Mini folder to a place where you can save files, such as your
echo  Documents folder or a USB drive, and open "Mini (portable)" there.
echo.
pause
exit /b 1
