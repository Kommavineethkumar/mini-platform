Mini (portable)
===============

1. Unzip this folder anywhere (a USB stick works).
2. Double-click "Mini (portable).cmd".

Everything Mini stores (your profile, apps, the browser's cookies and cache) goes into the "data" folder next to
mini.exe, so you can move or delete the whole folder. Nothing is written to the registry and no shortcut is made.

Mini draws its window with the Microsoft Edge WebView2 Runtime. Windows 11 and current Windows 10 have it. If
Mini tells you it is missing, install the "Evergreen Standalone Installer" from
https://developer.microsoft.com/microsoft-edge/webview2/ and start Mini again.

mini.exe is also the command line: open a terminal in this folder and run  mini --help
(for example  mini mcp  to use Mini from an external agent, or  mini portal  to run a Portal server).

Mini is licensed under the Apache License 2.0 (LICENSE.txt, NOTICE.txt). THIRD_PARTY_NOTICES.md lists the
open-source software inside Mini and its licences.

Windows may show a "Windows protected your PC" notice for a download that is not yet widely used. Choose "More info",
then "Run anyway". Check the download against SHA256SUMS first if you want to be sure it is the file we published.
