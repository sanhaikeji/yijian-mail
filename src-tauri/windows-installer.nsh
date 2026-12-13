; 驿简 Mail — NSIS 安装器微调（Tauri installerHooks）
!macro NSIS_HOOK_PREFINISHPAGE
  ; 静默安装 /S 时不需要「运行应用」勾选项带来的歧义
  !ifdef SILENT
    !undef MUI_FINISHPAGE_RUN
  !endif
!macroend