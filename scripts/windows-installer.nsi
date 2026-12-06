Unicode true
!include "MUI2.nsh"
!include "WinVer.nsh"
!include "x64.nsh"
!ifndef APP_DIR
  !error "APP_DIR is required"
!endif
!ifndef VERSION
  !error "VERSION is required"
!endif
!ifndef OUTPUT
  !error "OUTPUT is required"
!endif
; marjuk06 start
!ifdef SIGN_UNINSTALL_CMD
  !uninstfinalize '${SIGN_UNINSTALL_CMD}'
!endif
; marjuk06end
Var InstallDescription
Var ExistingVersion
Name "Open Studio ${VERSION}"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Open Studio"
RequestExecutionLevel user
SetCompressor /FINAL zlib
CRCCheck on
ShowInstDetails show
ShowUninstDetails show
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Open Studio"
VIAddVersionKey "FileDescription" "Open Studio Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Open Studio contributors"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\open-studio.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Launch Open Studio"
!define MUI_WELCOMEPAGE_TEXT "$InstallDescription"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
Function .onInit
  SetShellVarContext current
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "This build requires 64-bit Windows."
    Abort
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "Open Studio requires Windows 10 or newer."
    Abort
  ${EndIf}
  SetRegView 64
  StrCpy $InstallDescription "Install Open Studio for your Windows account.$\r$\n$\r$\nThe application runtime and FFmpeg are included. Administrator access is not required.$\r$\n$\r$\nYour recordings, settings and integrations are kept separately from application files."
  ReadRegStr $ExistingVersion HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenStudio" "DisplayVersion"
  ${If} $ExistingVersion != ""
    StrCpy $InstallDescription "Update Open Studio $ExistingVersion to ${VERSION}.$\r$\n$\r$\nSetup replaces the application files in your existing installation. You do not need to uninstall the previous version.$\r$\n$\r$\nYour recordings, settings, device choices and configured integrations are preserved. Close Open Studio before continuing."
  ${EndIf}
  ReadRegStr $0 HKCU "Software\OpenStudio" "InstallDir"
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}
  check_running:
  FindWindow $0 "" "Open Studio"
  ${If} $0 != 0
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "Close Open Studio before installing or updating. Finish any recording and wait for its uploads first." IDOK check_running
    Abort
  ${EndIf}
FunctionEnd
Section "Open Studio (required)" AppFiles
  SectionIn RO
  SetOverwrite on
  SetOutPath "$INSTDIR"
  File /r "${APP_DIR}\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\OpenStudio" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenStudio" "DisplayName" "Open Studio"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenStudio" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenStudio" "Publisher" "Open Studio"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenStudio" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenStudio" "DisplayIcon" "$INSTDIR\open-studio.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenStudio" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenStudio" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenStudio" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenStudio" "NoRepair" 1
  CreateDirectory "$SMPROGRAMS\Open Studio"
  CreateShortcut "$SMPROGRAMS\Open Studio\Open Studio.lnk" "$INSTDIR\open-studio.exe"
  CreateShortcut "$SMPROGRAMS\Open Studio\Uninstall.lnk" "$INSTDIR\Uninstall.exe"
SectionEnd
Section /o "Desktop shortcut" DesktopShortcut
  CreateShortcut "$DESKTOP\Open Studio.lnk" "$INSTDIR\open-studio.exe"
SectionEnd
Function un.onInit
  SetShellVarContext current
  SetRegView 64
  check_running:
  FindWindow $0 "" "Open Studio"
  ${If} $0 != 0
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "Close Open Studio before uninstalling. Finish any recording first." IDOK check_running
    Abort
  ${EndIf}
FunctionEnd
Section "Uninstall"
  ; Delete only installed application files. Never recursively delete a user's
  ; recording folder, preferences, or extra files placed in the install directory.
  !include "${UNINSTALL_LIST}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$DESKTOP\Open Studio.lnk"
  Delete "$SMPROGRAMS\Open Studio\Open Studio.lnk"
  Delete "$SMPROGRAMS\Open Studio\Uninstall.lnk"
  RMDir "$SMPROGRAMS\Open Studio"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenStudio"
  DeleteRegValue HKCU "Software\OpenStudio" "InstallDir"
SectionEnd
