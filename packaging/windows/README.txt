Mini (portable)
===============

To start
--------
1. If this folder is still inside the ZIP file, extract it first: right-click
   the ZIP file and choose Extract All. Put the folder anywhere you can save
   files, such as Documents or a USB drive.
2. Double-click "Mini (portable).cmd".

Your notes and settings are kept in the "data" folder, next to mini.exe. Move
or copy the whole Mini folder and they come along.

To update
---------
Close Mini. Extract the new ZIP file and copy your "data" folder into the new
Mini folder.

To remove
---------
Close Mini and delete this folder. That deletes your notes and settings too.
Windows can keep a few entries of its own, such as Mini's name in the list of
programs that show notifications.

If Mini does not open
---------------------
Mini shows its window with Microsoft Edge WebView2. Windows 11 has it, and most
Windows 10 computers do. If it is missing, get the "Evergreen" version from
https://developer.microsoft.com/microsoft-edge/webview2/
and start Mini again.

For the command line
--------------------
Open PowerShell in this folder and run  .\mini.exe --help
To use the notes and settings of this folder, first run
  $env:MINI_HOME = "$PWD\data"
.\mini.exe mcp     lets another AI agent use Mini
.\mini.exe portal  runs a Portal server

Licence
-------
Mini is licensed under the Apache License 2.0 (LICENSE.txt, NOTICE.txt).
THIRD_PARTY_NOTICES.md lists the open-source software inside Mini.
