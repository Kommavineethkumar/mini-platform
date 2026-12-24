; Mini for Windows: a per-user installer (no administrator prompt).  NSIS 3.x, Unicode.
;
; Built by scripts/package-windows.sh (cross build, Linux or macOS) or scripts/package-windows.ps1 (Windows):
;
;   makensis -DVERSION=0.1.0 -DEXE=path\to\mini.exe -DOUTFILE=Mini-0.1.0-windows-x64-setup.exe ^
;            [-DLOADER_DLL=WebView2Loader.dll] [-DWEBVIEW2=MicrosoftEdgeWebview2Setup.exe] [-DSIGN_SCRIPT=sign.cmd] mini.nsi
;
; Installs to %LOCALAPPDATA%\Programs\Mini, adds a Start menu entry and (optionally) a desktop shortcut, makes sure the
; Microsoft Edge WebView2 Runtime (the window's engine) is present, and registers an uninstaller under HKCU, so
; "Apps > Installed apps" lists it. Silent install for winget and managed PCs:   Mini-setup.exe /S [/D=C:\path] [/DESKTOP]
; Mini's data (the profile folder) is never touched by the uninstaller.

Unicode true
SetCompressor /SOLID lzma

!ifndef VERSION
  !error "pass -DVERSION=x.y.z"
!endif
!ifndef EXE
  !error "pass -DEXE=path\to\mini.exe"
!endif
!ifndef OUTFILE
  !define OUTFILE "Mini-setup.exe"
!endif
!ifndef ICON
  !define ICON "..\..\assets\brand\mini.ico"
!endif
; 0.1.0 -> 0.1.0.0
!ifndef VERSION_NUMERIC
  !define VERSION_NUMERIC "${VERSION}.0"
!endif

!define APP "Mini"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}"
; The AppUserModelID Windows files Mini's toast notifications under (Settings > System > Notifications lists "Mini" by this
; registration). It must equal AUMID in crates/mini-desktop/src/notifications/windows.rs and the macOS bundle id.
!define AUMID "dev.mini.Mini"
!define AUMID_KEY "Software\Classes\AppUserModelId\${AUMID}"
; A mini://open?app=...&view=... link clicked in another program starts mini.exe with the address as its one argument.
!define URL_KEY "Software\Classes\mini"
!define AI_URL_KEY "Software\Classes\ai"
!define AI_URL_NAME "URL:Mini Agent link"
!define WV2_CLIENT "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define WV2_URL "https://go.microsoft.com/fwlink/p/?LinkId=2124703"

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!insertmacro GetParameters
!insertmacro GetOptions
!insertmacro GetSize

Name "${APP}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
InstallDirRegKey HKCU "Software\${APP}" "InstallDir"
RequestExecutionLevel user
ManifestDPIAware true
ManifestSupportedOS all
BrandingText "${APP} ${VERSION}"
ShowInstDetails nevershow
ShowUninstDetails nevershow

VIProductVersion "${VERSION_NUMERIC}"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "${APP} installer"
VIAddVersionKey "CompanyName" "${APP}"
VIAddVersionKey "LegalCopyright" "Copyright (c) Mini contributors"

!ifdef SIGN_SCRIPT
  ; Sign the uninstaller that makensis generates: it runs this batch file with the uninstaller's path as %1
  ; (only possible when the installer is built on Windows, since makensis has to run the installer stub).
  !uninstfinalize '"${SIGN_SCRIPT}" "%1"' = 0
!endif

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!ifdef WELCOME_BMP
  !define MUI_WELCOMEFINISHPAGE_BITMAP "${WELCOME_BMP}"
  !define MUI_UNWELCOMEFINISHPAGE_BITMAP "${WELCOME_BMP}"
!endif
!ifdef HEADER_BMP
  !define MUI_HEADERIMAGE
  !define MUI_HEADERIMAGE_BITMAP "${HEADER_BMP}"
  !define MUI_HEADERIMAGE_RIGHT
!endif
!define MUI_WELCOMEPAGE_TEXT "This installs Mini for your account only. It does not need administrator rights.$\r$\n$\r$\nClose Mini first if it is running."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Start Mini"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchMini

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; ---------------------------------------------------------------- install
Section "Mini" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"
  File "/oname=mini.exe" "${EXE}"
  File "/oname=mini.ico" "${ICON}"
!ifdef NOTICES
  File "/oname=THIRD_PARTY_NOTICES.md" "${NOTICES}"
!endif
!ifdef LICENSE_TXT
  File "/oname=LICENSE.txt" "${LICENSE_TXT}"
!endif
!ifdef NOTICE_TXT
  File "/oname=NOTICE.txt" "${NOTICE_TXT}"
!endif
!ifdef LOADER_DLL
  ; Only the mingw (x86_64-pc-windows-gnu) build needs it; the MSVC build links the loader in.
  File "${LOADER_DLL}"
!endif
  WriteUninstaller "$INSTDIR\uninstall.exe"

  ; The shortcut's "Start in" folder is the person's profile folder, never the install folder.
  SetOutPath "$PROFILE"
  CreateShortCut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\mini.exe" "" "$INSTDIR\mini.ico" 0 SW_SHOWNORMAL "" "Mini"

  WriteRegStr HKCU "Software\${APP}" "InstallDir" "$INSTDIR"
  ; Native notifications (P3d): per-user AppUserModelID registration, so a toast shows "Mini" and its icon (no admin rights).
  WriteRegStr HKCU "${AUMID_KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${AUMID_KEY}" "IconUri" "$INSTDIR\mini.ico"
  WriteRegDWORD HKCU "${AUMID_KEY}" "ShowInSettings" 1

  ; mini: links (per user, like the rest of this install). Mini reads only the address; the shell decides what opens.
  WriteRegStr HKCU "${URL_KEY}" "" "URL:Mini link"
  WriteRegStr HKCU "${URL_KEY}" "URL Protocol" ""
  WriteRegStr HKCU "${URL_KEY}\DefaultIcon" "" "$INSTDIR\mini.ico"
  WriteRegStr HKCU "${URL_KEY}\shell\open\command" "" '"$INSTDIR\mini.exe" "%1"'
  ; ai: links (a chat in the Agent). A short name another program may use too: when one has it, it keeps it.
  ReadRegStr $0 HKCR "ai\shell\open\command" ""
  ReadRegStr $1 HKCU "${AI_URL_KEY}" ""
  ${If} $0 == ""
  ${OrIf} $1 == "${AI_URL_NAME}"
    WriteRegStr HKCU "${AI_URL_KEY}" "" "${AI_URL_NAME}"
    WriteRegStr HKCU "${AI_URL_KEY}" "URL Protocol" ""
    WriteRegStr HKCU "${AI_URL_KEY}\DefaultIcon" "" "$INSTDIR\mini.ico"
    WriteRegStr HKCU "${AI_URL_KEY}\shell\open\command" "" '"$INSTDIR\mini.exe" "%1"'
  ${EndIf}
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\mini.ico"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"

  Call EnsureWebView2
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd

Section /o "Desktop shortcut" SecDesktop
  SetOutPath "$PROFILE"
  CreateShortCut "$DESKTOP\${APP}.lnk" "$INSTDIR\mini.exe" "" "$INSTDIR\mini.ico" 0 SW_SHOWNORMAL "" "Mini"
SectionEnd

LangString DESC_Main ${LANG_ENGLISH} "Mini and its Start menu entry."
LangString DESC_Desktop ${LANG_ENGLISH} "Also put a Mini shortcut on the desktop."
!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} $(DESC_Main)
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} $(DESC_Desktop)
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Function .onInit
  ; Silent installs: /DESKTOP asks for the desktop shortcut (it is off otherwise).
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/DESKTOP" $R1
  ${IfNot} ${Errors}
    SectionSetFlags ${SecDesktop} ${SF_SELECTED}
  ${EndIf}
FunctionEnd

Function LaunchMini
  SetOutPath "$PROFILE"
  Exec '"$INSTDIR\mini.exe"'
FunctionEnd

; Is the WebView2 Runtime installed (for this machine or this user)?  $0 = 1 when it is.
Function HasWebView2
  StrCpy $0 0
  ReadRegStr $1 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WV2_CLIENT}" "pv"
  ${If} $1 == ""
    ReadRegStr $1 HKCU "Software\Microsoft\EdgeUpdate\Clients\${WV2_CLIENT}" "pv"
  ${EndIf}
  ${If} $1 != ""
  ${AndIf} $1 != "0.0.0.0"
    StrCpy $0 1
  ${EndIf}
FunctionEnd

; The Evergreen bootstrapper installs the runtime for the current user when it is not run as an administrator.
Function EnsureWebView2
  Call HasWebView2
  ${If} $0 == 1
    Return
  ${EndIf}
  DetailPrint "Installing the Microsoft Edge WebView2 Runtime"
  InitPluginsDir
!ifdef WEBVIEW2
  File "/oname=$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" "${WEBVIEW2}"
!else
  ; Not bundled in this build: Windows 10 and later ship curl.exe.
  nsExec::ExecToLog '"$SYSDIR\curl.exe" -L --fail --silent -o "$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" "${WV2_URL}"'
  Pop $2
  StrCmp $2 "0" 0 webview2_manual
!endif
  ; Pass the path as data: a user's temp directory can contain spaces or quotes.
  System::Call 'kernel32::SetEnvironmentVariable(t "MINI_WEBVIEW2_BOOTSTRAPPER", t "$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe") i.r2'
  StrCmp $2 "0" webview2_manual
  ; FILE_SHARE_READ keeps the verified bytes in place through process creation.
  System::Call 'kernel32::CreateFile(t "$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe", i 0x80000000, i 1, p 0, i 3, i 0, p 0) p.r3'
  IntCmp $3 -1 webview2_manual
  nsExec::ExecToLog `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "\
    $$s = Get-AuthenticodeSignature -LiteralPath $$env:MINI_WEBVIEW2_BOOTSTRAPPER -ErrorAction Stop; \
    if ($$s.Status -eq 'Valid' -and $$s.SignatureType -eq 'Authenticode' -and \
        $$s.SignerCertificate.Subject -ceq 'CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US') { exit 0 }; exit 1"`
  Pop $2
  StrCmp $2 "0" 0 webview2_close
  ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $2
webview2_close:
  System::Call 'kernel32::CloseHandle(p r3)'
  Call HasWebView2
  StrCmp $0 "1" webview2_done
webview2_manual:
  DetailPrint "Get the WebView2 Runtime from https://developer.microsoft.com/microsoft-edge/webview2/"
  MessageBox MB_OK|MB_ICONEXCLAMATION "Mini needs the Microsoft Edge WebView2 Runtime to show its window, and it could not be installed automatically.$\r$\n$\r$\nGet it from https://developer.microsoft.com/microsoft-edge/webview2/ and then start Mini." /SD IDOK
webview2_done:
FunctionEnd

; ---------------------------------------------------------------- uninstall
Section "Uninstall"
  Delete "$SMPROGRAMS\${APP}.lnk"
  Delete "$DESKTOP\${APP}.lnk"
  Delete "$INSTDIR\mini.exe"
  Delete "$INSTDIR\mini.ico"
  Delete "$INSTDIR\THIRD_PARTY_NOTICES.md"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\NOTICE.txt"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\uninstall.exe"
  ; Only removes the folder when nothing else is in it. The profile (data) folder is elsewhere and is kept.
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\${APP}"
  DeleteRegKey HKCU "${AUMID_KEY}"
  DeleteRegKey HKCU "${URL_KEY}"
  ReadRegStr $0 HKCU "${AI_URL_KEY}" ""
  ${If} $0 == "${AI_URL_NAME}"
    DeleteRegKey HKCU "${AI_URL_KEY}"
  ${EndIf}
  ; Background Mini (AK20): "Start Mini at login" lives in the per-user Run key.
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Mini"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd
