; Extra rules for the Windows installer. electron-builder picks this file up by its name (build/installer.nsh).

; Must equal build.fileAssociations[0].name in package.json; tests/shell.test.cjs checks that.
!define WATW_FILECLASS "WATW.MiDi.Player.ASCII.Sequence"

; Always install for the current user. Nothing outside the user's own profile and registry hive is touched and
; no administrator prompt appears. Without this the installer also offers "anyone who uses this computer".
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; The stock uninstall removes the file class and the "Open with" entry, but leaves the default value it wrote on each
; extension key (".mid" -> the class), which then points at a class that no longer exists.
; Delete a key only when nothing is left in it: no subkeys and no values (an empty default counts as nothing).
!macro watwDeleteKeyIfEmpty KEY
  ReadRegStr $R1 SHELL_CONTEXT "${KEY}" ""
  EnumRegValue $R2 SHELL_CONTEXT "${KEY}" 0
  EnumRegValue $R3 SHELL_CONTEXT "${KEY}" 1
  EnumRegKey $R4 SHELL_CONTEXT "${KEY}" 0
  ${if} $R1 == ""
  ${andIf} $R2 == ""
  ${andIf} $R3 == ""
  ${andIf} $R4 == ""
    DeleteRegKey SHELL_CONTEXT "${KEY}"
  ${endIf}
!macroend

; Take this program's entries off one extension. Another program's default, values and subkeys are left alone.
!macro watwDropFileType EXT
  ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  ${if} $R0 == "${WATW_FILECLASS}"
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  ${endIf}
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${WATW_FILECLASS}"
  !insertmacro watwDeleteKeyIfEmpty "Software\Classes\.${EXT}\OpenWithProgids"
  !insertmacro watwDeleteKeyIfEmpty "Software\Classes\.${EXT}"
!macroend

!macro customUnInstall
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  !insertmacro watwDropFileType "mid"
  !insertmacro watwDropFileType "midi"
  !insertmacro watwDropFileType "kar"
  !insertmacro watwDropFileType "rmi"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${WATW_FILECLASS}"
  !insertmacro UPDATEFILEASSOC
  ClearErrors
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend

; electron-builder writes the open command as: <program path> "%1" with no quotes around the path, and the path
; holds spaces. Quote it so Windows never has to guess where the program name ends, then tell Explorer.
!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\${WATW_FILECLASS}\shell\open\command" "" `"$appExe" "%1"`
  !insertmacro UPDATEFILEASSOC
!macroend
