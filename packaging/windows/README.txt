Mini (portable)
===============

1. Unzip this folder to a writable location.
2. Double-click "Mini (portable).cmd".

The launcher sets MINI_HOME to the "data" folder beside mini.exe for the Mini profile, apps and browser data.
Windows features such as notifications can also create per-user registry entries.

Mini draws its window with the Microsoft Edge WebView2 Runtime. If the runtime is missing, get the Evergreen
Runtime from https://developer.microsoft.com/microsoft-edge/webview2/ and start Mini again.

For the CLI, open PowerShell in this folder and run .\mini.exe --help. To use the portable profile in the
same session, set $env:MINI_HOME = "$PWD\data" first. Use .\mini.exe mcp for an external agent or
.\mini.exe portal to run a Portal server.

Mini is licensed under the Apache License 2.0 (LICENSE.txt, NOTICE.txt). THIRD_PARTY_NOTICES.md lists the
open-source software inside Mini and its licences.
