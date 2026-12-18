'use client';

import { useState } from 'react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { useBannerTarget } from '@/hooks/use-banner-target';

const MAC_URL = process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL ?? '';
const WIN_URL = process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL_WIN ?? '';

/**
 * 자동 업데이트가 없는 옛 데스크탑 앱(v7.131.0 미만)에서 앱 화면이 뜰 때(앱을 켜거나 다시 로그인할 때) 한 번 '새 버전 설치' 안내.
 * 옛 앱은 설치 프로그램을 실행할 기능이 없어(웹이 열 수 있는 것은 파일 열기·창 띄우기 등뿐) 설치까지 자동은 불가 —
 * [지금 받기]가 기본 브라우저로 내려받기를 시작하고 설치는 사용자가 한다. 판정은 사이드바 받기 버튼과 같은 lib/desktop/banner-target.
 * AppLayout 에 한 번만 마운트한다(로그아웃하면 사라졌다가 다시 로그인하면 새로 마운트되어 다시 보인다).
 */
export function DesktopUpdateModal() {
  const target = useBannerTarget();
  const [dismissed, setDismissed] = useState(false);
  const url = target === 'update-win' ? WIN_URL : target === 'update-mac' ? MAC_URL : '';
  if (!url || dismissed) return null;

  return (
    <Modal
      open
      onClose={() => setDismissed(true)}
      title="새 데스크탑앱으로 바꿔 주세요"
      description="지금 쓰시는 앱은 이전 버전이에요. 새 버전을 한 번만 받아 덮어 설치해 주세요(윈도우는 그 뒤로 자동으로 업데이트돼요)."
      size="sm"
    >
      <div className="flex flex-col gap-5">
        <ol className="flex flex-col gap-1.5 text-[13px] text-foreground-secondary">
          <li>1. [지금 받기]를 누르면 브라우저에서 설치 파일을 받아요.</li>
          <li>2. 받은 파일을 열어 설치하세요(지우지 않고 덮어 설치하면 돼요).</li>
          <li>3. 클리오를 다시 켜면 끝이에요.</li>
        </ol>
        <div className="flex justify-end gap-2.5">
          <Button variant="secondary" size="sm" onClick={() => setDismissed(true)}>나중에</Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              // 앱 밖 주소는 옛 앱도 기본 브라우저로 연다(v7.87.0·v7.126.0 shell.openExternal 확인)
              window.open(url, '_blank', 'noopener,noreferrer');
              setDismissed(true);
            }}
          >
            지금 받기
          </Button>
        </div>
      </div>
    </Modal>
  );
}
