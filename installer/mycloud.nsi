; MyCloud — instalador de Windows (NSIS)
;
; Lo compila `scripts/build-installer.mjs`, que deja en STAGE:
;   app\      el programa (server\, public\, package.json, README.md)
;   runtime\  mycloud-server.exe (Node para Windows sin ventana de consola)
;   MyCloud.ico
;
; La instalación es por usuario (sin administrador) en %LOCALAPPDATA%\Programs\MyCloud.
; El instalador no abre ninguna consola: los accesos directos lanzan el servidor
; en segundo plano y el propio servidor abre el panel en el navegador.

Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"

!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!ifndef STAGE
  !define STAGE "..\dist\installer"
!endif
!ifndef OUTFILE
  !define OUTFILE "..\dist\MyCloud-Setup.exe"
!endif

!define APPNAME "MyCloud"
!define APPEXE "mycloud-server.exe"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MyCloud"

Name "${APPNAME} ${VERSION}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\MyCloud"
InstallDirRegKey HKCU "Software\MyCloud" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
BrandingText "MyCloud · tu nube privada, en tu ordenador"

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "MyCloud"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "FileDescription" "Instalador de MyCloud"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "CompanyName" "MyCloud"
VIAddVersionKey /LANG=1033 "LegalCopyright" "MyCloud"

!define MUI_ICON "${STAGE}\MyCloud.ico"
!define MUI_UNICON "${STAGE}\MyCloud.ico"
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "MyCloud ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "Se instalará MyCloud para tu usuario.$\r$\n$\r$\n• No hace falta instalar Node.js ni nada más: el paquete lo incluye.$\r$\n• No pide permisos de administrador y no abre ninguna ventana de consola.$\r$\n• Al terminar se abre el panel para crear tu cuenta y configurarlo todo.$\r$\n$\r$\nTus archivos y tus datos se quedan en este equipo."

!define MUI_FINISHPAGE_TITLE "MyCloud está listo"
!define MUI_FINISHPAGE_TEXT "El panel se abre en tu navegador.$\r$\n$\r$\nSi no aparece, abre el acceso directo «MyCloud» del escritorio o entra en http://127.0.0.1:8090$\r$\n$\r$\nPara detenerlo, usa «Detener MyCloud» en el menú Inicio."
!define MUI_FINISHPAGE_RUN "$INSTDIR\runtime\mycloud-server.exe"
!define MUI_FINISHPAGE_RUN_FUNCTION AbrirPanel
!define MUI_FINISHPAGE_RUN_TEXT "Abrir el panel de MyCloud ahora"
!define MUI_FINISHPAGE_NOREBOOTSUPPORT

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Spanish"
!insertmacro MUI_LANGUAGE "English"

; Lanza el servidor sin ventana; él mismo abre el panel en el navegador.
Function AbrirPanel
  Exec '"$INSTDIR\runtime\${APPEXE}" "$INSTDIR\server\index.js" --open'
FunctionEnd

Function .onInit
  ; Una instalación anterior puede estar corriendo: se para para poder
  ; reemplazar los archivos (oculto, sin consola).
  nsExec::Exec 'taskkill /F /IM ${APPEXE}'
FunctionEnd

Section "MyCloud" SecMain
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File /r "${STAGE}\app\*.*"

  SetOutPath "$INSTDIR\runtime"
  File "/oname=${APPEXE}" "${STAGE}\runtime\${APPEXE}"

  SetOutPath "$INSTDIR"
  File "/oname=MyCloud.ico" "${STAGE}\MyCloud.ico"

  CreateShortCut "$DESKTOP\MyCloud.lnk" "$INSTDIR\runtime\${APPEXE}" '"$INSTDIR\server\index.js" --open' "$INSTDIR\MyCloud.ico" 0 SW_SHOWNORMAL
  CreateDirectory "$SMPROGRAMS\MyCloud"
  CreateShortCut "$SMPROGRAMS\MyCloud\MyCloud.lnk" "$INSTDIR\runtime\${APPEXE}" '"$INSTDIR\server\index.js" --open' "$INSTDIR\MyCloud.ico" 0 SW_SHOWNORMAL
  CreateShortCut "$SMPROGRAMS\MyCloud\Detener MyCloud.lnk" "$INSTDIR\runtime\${APPEXE}" '"$INSTDIR\server\index.js" --stop' "$INSTDIR\MyCloud.ico" 0 SW_SHOWNORMAL
  CreateShortCut "$SMPROGRAMS\MyCloud\Desinstalar MyCloud.lnk" "$INSTDIR\Uninstall.exe"

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "Software\MyCloud" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "MyCloud"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\MyCloud.ico"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "MyCloud"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINSTKEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  nsExec::Exec 'taskkill /F /IM ${APPEXE}'

  Delete "$DESKTOP\MyCloud.lnk"
  Delete "$SMPROGRAMS\MyCloud\MyCloud.lnk"
  Delete "$SMPROGRAMS\MyCloud\Detener MyCloud.lnk"
  Delete "$SMPROGRAMS\MyCloud\Desinstalar MyCloud.lnk"
  RMDir "$SMPROGRAMS\MyCloud"

  IfFileExists "$INSTDIR\data\*.*" 0 sinDatos
    IfSilent sinDatos
    MessageBox MB_YESNO|MB_ICONQUESTION "¿Borrar también tus datos (usuarios, enlaces y registro)?$\r$\n$\r$\nSi eliges No, se conserva la carpeta data." IDNO sinDatos
    RMDir /r "$INSTDIR\data"
  sinDatos:

  RMDir /r "$INSTDIR\server"
  RMDir /r "$INSTDIR\public"
  RMDir /r "$INSTDIR\runtime"
  Delete "$INSTDIR\package.json"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\MyCloud.ico"
  Delete "$INSTDIR\server.pid"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"

  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "Software\MyCloud"
SectionEnd
