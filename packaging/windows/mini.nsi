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
; A silent install or uninstall stops with exit code 32 (packaging/winget reads it), before it changes a file, when Mini
; is running.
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
!define WV2_PAGE "https://developer.microsoft.com/microsoft-edge/webview2/"
!define HOME_PAGE "https://mini-platform-downloads.web.app/"
; The tooltip of the Start menu and desktop shortcuts.
!define TIP "A browser, an AI agent, a terminal and notes in one window"
; Behind the flower on the first and last page. The same value as PANEL in make_installer_art.py.
!define PANEL_COLOR "1B1436"

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!include "WinVer.nsh"
!include "x64.nsh"
!include "Win\COM.nsh"
!include "Win\Propkey.nsh"
!insertmacro GetParameters
!insertmacro GetOptions
!insertmacro GetSize
!insertmacro GetTime

Name "${APP}"
Caption "${APP} Setup"
UninstallCaption "Uninstall ${APP}"
; The Windows interface font. MUI's own default is the 8 point font of Windows 95.
SetFont "Segoe UI" 9
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
InstallDirRegKey HKCU "Software\${APP}" "InstallDir"
RequestExecutionLevel user
ManifestDPIAware true
ManifestSupportedOS all
; A file that cannot be written stops the setup (Retry or Cancel). "Ignore" would leave half of two versions.
AllowSkipFiles off
BrandingText "${APP} ${VERSION}"
ShowInstDetails nevershow
ShowUninstDetails nevershow

VIProductVersion "${VERSION_NUMERIC}"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "${APP} Setup"
VIAddVersionKey "CompanyName" "${APP}"
VIAddVersionKey "LegalCopyright" "Copyright (c) Mini contributors"

!ifdef SIGN_SCRIPT
  ; Sign the uninstaller that makensis generates: it runs this batch file with the uninstaller's path as %1
  ; (only possible when the installer is built on Windows, since makensis has to run the installer stub).
  !uninstfinalize '"${SIGN_SCRIPT}" "%1"' = 0
!endif

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
; The pictures (art\, drawn by make_installer_art.py). MUI wants one of each up front; ShowPicture then puts in the one
; made for this display's scale, at its own size, so nothing is stretched.
!define MUI_WELCOMEFINISHPAGE_BITMAP "art\panel-100.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "art\panel-100.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "art\header-100.bmp"
!define MUI_HEADERIMAGE_RIGHT
!define MUI_CUSTOMFUNCTION_GUIINIT HeaderPicture
!define MUI_CUSTOMFUNCTION_UNGUIINIT un.HeaderPicture

Var Before     ; the version that is already in $INSTDIR ("" for a first install, "an earlier version" when unknown)
Var OnDesktop  ; 1: also put a shortcut on the desktop
Var NeedsWeb   ; 1: the WebView2 Runtime is missing, and setup could not add it
Var Title
Var Words
Var Doing
Var Font
Var Picture

!define MUI_WELCOMEPAGE_TITLE "$Title"
!define MUI_WELCOMEPAGE_TEXT "$Words"
!define MUI_PAGE_CUSTOMFUNCTION_PRE WelcomePre
!define MUI_PAGE_CUSTOMFUNCTION_SHOW WelcomeShow
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE WelcomeLeave
!insertmacro MUI_PAGE_WELCOME

!define MUI_PAGE_HEADER_TEXT "Where to put Mini"
!define MUI_PAGE_HEADER_SUBTEXT "You can keep the folder shown here."
!define MUI_DIRECTORYPAGE_TEXT_TOP "Your notes and settings are kept in a different place, so they stay when you update or remove Mini.$\r$\n$\r$\nPress Install to start."
!define MUI_DIRECTORYPAGE_TEXT_DESTINATION "Folder"
!define MUI_PAGE_CUSTOMFUNCTION_PRE FolderPre
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE StopIfOpen
!insertmacro MUI_PAGE_DIRECTORY

!define MUI_PAGE_HEADER_TEXT "$Doing Mini"
!define MUI_PAGE_HEADER_SUBTEXT "This does not take long."
!define MUI_INSTFILESPAGE_ABORTHEADER_TEXT "Mini was not installed"
!define MUI_INSTFILESPAGE_ABORTHEADER_SUBTEXT "Setup stopped before it was done. You can start it again."
!insertmacro MUI_PAGE_INSTFILES

!define MUI_FINISHPAGE_NOREBOOTSUPPORT
!define MUI_FINISHPAGE_TITLE "$Title"
!define MUI_FINISHPAGE_TEXT "$Words"
!define MUI_FINISHPAGE_TEXT_LARGE
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Start Mini"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchMini
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Put a shortcut on the desktop"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION DesktopShortcut
!define MUI_FINISHPAGE_LINK "Get WebView2 from Microsoft"
!define MUI_FINISHPAGE_LINK_LOCATION "${WV2_PAGE}"
!define MUI_PAGE_CUSTOMFUNCTION_PRE FinishPre
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FinishShow
!insertmacro MUI_PAGE_FINISH

!define MUI_PAGE_HEADER_TEXT "Uninstall Mini"
!define MUI_PAGE_HEADER_SUBTEXT "Remove Mini from this computer."
!define MUI_UNCONFIRMPAGE_TEXT_TOP "This removes Mini and its shortcuts.$\r$\n$\r$\nYour notes and settings stay on this computer."
!define MUI_UNCONFIRMPAGE_TEXT_LOCATION "Folder"
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE un.StopIfOpen
!insertmacro MUI_UNPAGE_CONFIRM

!define MUI_PAGE_HEADER_TEXT "Removing Mini"
!define MUI_PAGE_HEADER_SUBTEXT "This does not take long."
!define MUI_UNINSTFILESPAGE_ABORTHEADER_TEXT "Mini was not removed"
!define MUI_UNINSTFILESPAGE_ABORTHEADER_SUBTEXT "Uninstall stopped before it was done. You can start it again."
!insertmacro MUI_UNPAGE_INSTFILES

!define MUI_FINISHPAGE_NOREBOOTSUPPORT
!define MUI_FINISHPAGE_TITLE "Mini is removed"
!define MUI_FINISHPAGE_TEXT "$Words"
!define MUI_FINISHPAGE_BUTTON "&Close"
!define MUI_FINISHPAGE_LINK "Open that folder"
!define MUI_FINISHPAGE_LINK_LOCATION "$APPDATA\Mini"
!define MUI_PAGE_CUSTOMFUNCTION_PRE un.FinishPre
!define MUI_PAGE_CUSTOMFUNCTION_SHOW un.FinishShow
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "English"

; ---------------------------------------------------------------- pictures and shared steps
; $Picture = the picture made for this display: the largest one that is not larger than its scale.
!macro PickPicture KIND
  System::Call 'user32::GetDC(p 0) p.R8'
  System::Call 'gdi32::GetDeviceCaps(p R8, i 88) i.R9' ; LOGPIXELSX: 96 at 100 %
  System::Call 'user32::ReleaseDC(p 0, p R8)'
  InitPluginsDir
  ${If} $R9 >= 288
    File "/oname=$PLUGINSDIR\${KIND}.bmp" "art\${KIND}-300.bmp"
  ${ElseIf} $R9 >= 192
    File "/oname=$PLUGINSDIR\${KIND}.bmp" "art\${KIND}-200.bmp"
  ${ElseIf} $R9 >= 168
    File "/oname=$PLUGINSDIR\${KIND}.bmp" "art\${KIND}-175.bmp"
  ${ElseIf} $R9 >= 144
    File "/oname=$PLUGINSDIR\${KIND}.bmp" "art\${KIND}-150.bmp"
  ${ElseIf} $R9 >= 120
    File "/oname=$PLUGINSDIR\${KIND}.bmp" "art\${KIND}-125.bmp"
  ${Else}
    File "/oname=$PLUGINSDIR\${KIND}.bmp" "art\${KIND}-100.bmp"
  ${EndIf}
  System::Call 'user32::LoadImage(p 0, t "$PLUGINSDIR\${KIND}.bmp", i 0, i 0, i 0, i 0x10) p.R7'
  StrCpy $Picture $R7
!macroend

; The first and last page: the flower in the middle of a panel of one colour, and a larger title.
!macro ShowPanel IMAGE TITLE
  !insertmacro PickPicture panel
  SetCtlColors ${IMAGE} "" "${PANEL_COLOR}"
  ${NSD_AddStyle} ${IMAGE} 0x200 ; SS_CENTERIMAGE: keep the control's size and the picture's size
  SendMessage ${IMAGE} ${STM_SETIMAGE} 0 $Picture
  CreateFont $Font "Segoe UI Semibold" 14 600
  SendMessage ${TITLE} ${WM_SETFONT} $Font 0
!macroend

!macro SharedSteps UN
; The pages between: the app icon, in the top right corner with the same margin on three sides.
Function ${UN}HeaderPicture
  !insertmacro PickPicture header
  GetDlgItem $R6 $HWNDPARENT 1046
  SendMessage $R6 ${STM_SETIMAGE} 0 $Picture
  IntOp $R5 $R9 * ${HEADER_SIZE}
  IntOp $R5 $R5 / 96
  System::Call '*(i, i, i, i) p.R4'
  System::Call 'user32::GetClientRect(p $HWNDPARENT, p R4)'
  System::Call '*$R4(i, i, i.R3, i)'
  GetDlgItem $R2 $HWNDPARENT 1034
  System::Call 'user32::GetClientRect(p R2, p R4)'
  System::Call '*$R4(i, i, i, i.R2)'
  System::Free $R4
  IntOp $R2 $R2 - $R5
  IntOp $R2 $R2 / 2
  IntOp $R3 $R3 - $R5
  IntOp $R3 $R3 - $R2
  System::Call 'user32::SetWindowPos(p R6, p 0, i R3, i R2, i R5, i R5, i 0x14)'
FunctionEnd

; $0 = 1 while a running Mini holds $INSTDIR\mini.exe open.
Function ${UN}IsOpen
  StrCpy $0 0
  ${IfNot} ${FileExists} "$INSTDIR\mini.exe"
    Return
  ${EndIf}
  System::Call 'kernel32::CreateFile(t "$INSTDIR\mini.exe", i 0x40000000, i 7, p 0, i 3, i 0, p 0) p.r1 ?e'
  Pop $2
  ${If} $1 P<> -1
    System::Call 'kernel32::CloseHandle(p r1)'
  ${ElseIf} $2 = 32 ; ERROR_SHARING_VIOLATION
    StrCpy $0 1
  ${EndIf}
FunctionEnd

; Ask the person to close Mini before a file is touched. Cancel stays on the page (or, in a silent run, ends it).
Function ${UN}StopIfOpen
  ${Do}
    Call ${UN}IsOpen
    ${If} $0 = 0
      ${ExitDo}
    ${EndIf}
    ${If} ${Silent}
      SetErrorLevel 32
      Quit
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONINFORMATION "Mini is still open.$\r$\n$\r$\nClose Mini, then press Retry. If you do not see its window, right-click the Mini icon next to the clock and choose Quit Mini.$\r$\n$\r$\nAnother program that is using Mini, such as a coding agent, can also keep it open." IDRETRY +2
    Abort
  ${Loop}
FunctionEnd
!macroend
!define HEADER_SIZE 40
!insertmacro SharedSteps ""
!insertmacro SharedSteps "un."

; ---------------------------------------------------------------- install
Section "Mini" SecMain
  Call StopIfOpen
  ; The line above the bar says what is happening, in words, instead of the name of each file.
  SetDetailsPrint textonly
  DetailPrint "Copying Mini to this computer..."
  SetDetailsPrint none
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
  Push "$SMPROGRAMS\${APP}.lnk"
  Call MakeShortcut
  ${If} $Before != ""
  ${AndIf} ${FileExists} "$DESKTOP\${APP}.lnk"
    StrCpy $OnDesktop 1
  ${EndIf}
  ${If} $OnDesktop = 1
    Call DesktopShortcut
  ${EndIf}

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
  DeleteRegKey HKCU "${UNINST_KEY}" ; nothing of an older entry stays behind
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP}"
  WriteRegStr HKCU "${UNINST_KEY}" "URLInfoAbout" "${HOME_PAGE}"
  WriteRegStr HKCU "${UNINST_KEY}" "HelpLink" "${HOME_PAGE}#support"
  WriteRegStr HKCU "${UNINST_KEY}" "URLUpdateInfo" "${HOME_PAGE}"
  WriteRegStr HKCU "${UNINST_KEY}" "Comments" "${TIP}"
  ${GetTime} "" "L" $0 $1 $2 $3 $4 $5 $6
  WriteRegStr HKCU "${UNINST_KEY}" "InstallDate" "$2$1$0"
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

; A shortcut to Mini at the path on the stack. It carries Mini's AppUserModelID, so the pinned icon, the window and the
; notifications count as one app (the taskbar would show two otherwise).
Function MakeShortcut
  Exch $R9
  SetOutPath "$PROFILE"
  CreateShortCut "$R9" "$INSTDIR\mini.exe" "" "$INSTDIR\mini.ico" 0 SW_SHOWNORMAL "" "${TIP}"
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  ${If} $0 P<> 0
    ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}", .r1)'
    ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}", .r2)'
    ${If} $1 P<> 0
    ${AndIf} $2 P<> 0
      ${IPersistFile::Load} $1 '("$R9", ${STGM_READWRITE})'
      System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID}) p.r3'
      System::Call '*(&w64 "${AUMID}") p.r4'
      System::Call '*${SYSSTRUCT_PROPVARIANT}(${VT_LPWSTR},, p r4) p.r5'
      ${IPropertyStore::SetValue} $2 '($3, $5)'
      ${IPropertyStore::Commit} $2 ""
      ${IPersistFile::Save} $1 '("$R9", 1)'
      System::Free $3
      System::Free $4
      System::Free $5
    ${EndIf}
    !insertmacro ComHlpr_SafeRelease $2
    !insertmacro ComHlpr_SafeRelease $1
    ${IUnknown::Release} $0 ""
  ${EndIf}
  Pop $R9
FunctionEnd

Function DesktopShortcut
  Push "$DESKTOP\${APP}.lnk"
  Call MakeShortcut
FunctionEnd

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastBuild} 17763
    MessageBox MB_OK|MB_ICONINFORMATION "Mini needs 64-bit Windows 10 (version 1809 or newer) or Windows 11. This computer has an older Windows." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  ${IfNot} ${Silent}
    System::Call 'kernel32::CreateMutex(p 0, i 0, t "MiniSetup") p.r0 ?e'
    Pop $1
    ${If} $1 = 183 ; ERROR_ALREADY_EXISTS
      MessageBox MB_OK|MB_ICONINFORMATION "Mini Setup is already open."
      Quit
    ${EndIf}
  ${EndIf}

  ; Silent installs: /DESKTOP asks for the desktop shortcut (it is off otherwise).
  StrCpy $OnDesktop 0
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/DESKTOP" $R1
  ${IfNot} ${Errors}
    StrCpy $OnDesktop 1
  ${EndIf}

  StrCpy $Before ""
  StrCpy $Doing "Installing"
  ${If} ${FileExists} "$INSTDIR\mini.exe"
    ReadRegStr $Before HKCU "${UNINST_KEY}" "DisplayVersion"
    ${If} $Before == ""
      StrCpy $Before "an earlier version"
    ${EndIf}
    StrCpy $Doing "Updating"
  ${EndIf}
FunctionEnd

; ---------------------------------------------------------------- the pages
Function WelcomePre
  ${If} $Before == ""
    StrCpy $Title "Install Mini"
    StrCpy $Words "Setup adds Mini for your account only, so you do not need an administrator password."
  ${ElseIf} $Before == "${VERSION}"
    StrCpy $Title "Install Mini again"
    StrCpy $Words "Mini ${VERSION} is already on this computer. This puts a fresh copy in its place.$\r$\n$\r$\nYour notes and settings stay as they are."
  ${Else}
    StrCpy $Title "Update Mini"
    StrCpy $Words "This changes Mini from $Before to ${VERSION}.$\r$\n$\r$\nYour notes and settings stay as they are."
  ${EndIf}
  Call HasWebView2
  ${If} $0 = 0
    StrCpy $Words "$Words$\r$\n$\r$\nMini also needs Microsoft Edge WebView2 to show its window. It is missing here, so setup will add it. This needs an internet connection."
  ${EndIf}
FunctionEnd

Function WelcomeShow
  !insertmacro ShowPanel $mui.WelcomePage.Image $mui.WelcomePage.Title
  ; An update goes straight to work: it stays in the folder Mini is in.
  ${If} $Before == "${VERSION}"
    SendMessage $mui.Button.Next ${WM_SETTEXT} 0 "STR:&Install"
  ${ElseIf} $Before != ""
    SendMessage $mui.Button.Next ${WM_SETTEXT} 0 "STR:&Update"
  ${EndIf}
FunctionEnd

Function WelcomeLeave
  ${If} $Before != ""
    Call StopIfOpen
  ${EndIf}
FunctionEnd

Function FolderPre
  ${If} $Before != ""
    Abort
  ${EndIf}
FunctionEnd

Function FinishPre
  ${If} $NeedsWeb = 1
    StrCpy $Title "One more step"
    StrCpy $Words "Mini is installed, but setup could not add Microsoft Edge WebView2, which Mini needs to show its window.$\r$\n$\r$\nCheck your internet connection, get WebView2 with the link below, then start Mini."
  ${ElseIf} $Before == ""
    StrCpy $Title "Mini is installed"
    StrCpy $Words "You can always find Mini in the Start menu."
  ${ElseIf} $Before == "${VERSION}"
    StrCpy $Title "Mini is installed"
    StrCpy $Words "Your notes and settings are as you left them."
  ${Else}
    StrCpy $Title "Mini is up to date"
    StrCpy $Words "You now have Mini ${VERSION}. Your notes and settings are as you left them."
  ${EndIf}
FunctionEnd

Function FinishShow
  !insertmacro ShowPanel $mui.FinishPage.Image $mui.FinishPage.Title
  ${If} $NeedsWeb = 1
    ${NSD_Uncheck} $mui.FinishPage.Run
  ${Else}
    ShowWindow $mui.FinishPage.Link ${SW_HIDE}
  ${EndIf}
  ${If} ${FileExists} "$DESKTOP\${APP}.lnk"
    ShowWindow $mui.FinishPage.ShowReadme ${SW_HIDE}
  ${EndIf}
FunctionEnd

Function un.FinishPre
  StrCpy $Words "Thank you for trying Mini."
  ${If} ${FileExists} "$APPDATA\Mini\*.*"
    StrCpy $Words "Your notes and settings are still on this computer, in$\r$\n$APPDATA\Mini$\r$\n$\r$\nDelete that folder if you do not want them any more."
  ${EndIf}
FunctionEnd

Function un.FinishShow
  !insertmacro ShowPanel $mui.FinishPage.Image $mui.FinishPage.Title
  ${IfNot} ${FileExists} "$APPDATA\Mini\*.*"
    ShowWindow $mui.FinishPage.Link ${SW_HIDE}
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
; When it cannot, the last page says what to do ($NeedsWeb).
Function EnsureWebView2
  StrCpy $NeedsWeb 0
  Call HasWebView2
  ${If} $0 == 1
    Return
  ${EndIf}
  SetDetailsPrint textonly
  DetailPrint "Getting Microsoft Edge WebView2 from Microsoft..."
  SetDetailsPrint none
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
  SetDetailsPrint textonly
  DetailPrint "Adding Microsoft Edge WebView2. This can take a few minutes..."
  SetDetailsPrint none
  ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $2
webview2_close:
  System::Call 'kernel32::CloseHandle(p r3)'
  Call HasWebView2
  StrCmp $0 "1" webview2_done
webview2_manual:
  StrCpy $NeedsWeb 1
webview2_done:
FunctionEnd

; ---------------------------------------------------------------- uninstall
Section "Uninstall"
  Call un.StopIfOpen
  SetDetailsPrint textonly
  DetailPrint "Removing Mini..."
  SetDetailsPrint none
  Call un.AppShortcuts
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

; Apps that a person opened as programs of their own have a shortcut in Start > Mini Apps, and it starts mini.exe
; (crates/mini-desktop/src/satellite/win_identity.rs). Remove the ones that start this copy; leave every other one.
Function un.AppShortcuts
  FindFirst $R0 $R1 "$SMPROGRAMS\Mini Apps\*.lnk"
  ${DoWhile} $R1 != ""
    StrCpy $R2 ""
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
    ${If} $0 P<> 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}", .r1)'
      ${If} $1 P<> 0
        ${IPersistFile::Load} $1 '("$SMPROGRAMS\Mini Apps\$R1", ${STGM_READ})'
        ${IShellLink::GetPath} $0 '(.R2, ${NSIS_MAX_STRLEN}, 0, 0)'
        ${IUnknown::Release} $1 ""
      ${EndIf}
      ${IUnknown::Release} $0 ""
    ${EndIf}
    ${If} $R2 == "$INSTDIR\mini.exe"
      Delete "$SMPROGRAMS\Mini Apps\$R1"
    ${EndIf}
    FindNext $R0 $R1
  ${Loop}
  FindClose $R0
  RMDir "$SMPROGRAMS\Mini Apps" ; only when it is empty
FunctionEnd
