; 驿简 Mail — NSIS 安装器 hooks（Tauri installerHooks）
!include LogicLib.nsh

; 与 tauri-bundler UNINSTKEY 一致（productName = yijian-mail）
!define YM_UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\yijian-mail"

!macro YM_SilentUninstallIfRegistered ROOT
  ClearErrors
  ReadRegStr $0 ${ROOT} "${YM_UNINST_KEY}" "UninstallString"
  ${If} ${Errors}
    StrCpy $0 ""
  ${EndIf}
  ${If} $0 != ""
    DetailPrint "正在卸载已注册的旧版（${ROOT}）..."
    ; /S 静默，/UPDATE 按 Tauri 约定保留快捷方式等更新语义
    ExecWait '$0 /S /UPDATE' $1
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; 先 HKCU（无需提权），再 HKLM（曾选「为所有用户安装」的残留）
  !insertmacro YM_SilentUninstallIfRegistered HKCU
  !insertmacro YM_SilentUninstallIfRegistered HKLM
!macroend

!macro NSIS_HOOK_PREFINISHPAGE
  !ifdef SILENT
    !undef MUI_FINISHPAGE_RUN
  !endif
!macroend