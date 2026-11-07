@echo off
rem Portable Mini: keep all data in the "data" folder next to this file.
set "MINI_HOME=%~dp0data"
start "" "%~dp0mini.exe" %*
