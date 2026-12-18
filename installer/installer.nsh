; CLIO 윈도우 설치 프로그램 사용자 정의 — electron-builder nsis.include(스크립트 맨 앞 공통 헤더에 포함, MUI2 보다 먼저)
;
; 자동 업데이트의 [지금 다시 시작]으로 설치 프로그램이 뜰 때 진행 배너(SpiderBanner)가 다른 창 뒤에 떠
; 1~2분 동안 아무것도 안 보였다(대장 LG그램 실측). 앱이 설치 프로그램을 띄운 직후 꺼져 윈도우가 새 창을 앞으로 못 올린 것으로 본다.
; 설치 창이 만들어질 때(GUI 초기화) 최상위(HWND_TOPMOST)로 올리고 맨 앞으로 가져온다 — 설치가 끝나면 창이 닫히므로 남지 않는다.
!ifndef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_GUIINIT clioBringInstallerToFront

  Function clioBringInstallerToFront
    ; SetWindowPos(hwnd, HWND_TOPMOST=-1, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE=0x3)
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p -1, i 0, i 0, i 0, i 0, i 3)'
    BringToFront
  FunctionEnd
!endif
