'use client';

import { useEffect, useState } from 'react';

type Bridge = { attendance?: unknown; getAppVersion?: () => Promise<unknown> };

/**
 * 설치된 데스크탑 앱 버전.
 * - null: 웹 브라우저(앱 아님) 또는 아직 모름
 * - 'old': 버전을 알려 주는 통로가 없는 이전 앱(v7.129.1 이하)
 * - '7.130.0' 등: 앱 버전
 */
export function useDesktopAppVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    const bridge = (window as Window & { electronAPI?: Bridge }).electronAPI;
    if (!bridge?.attendance) return;
    let alive = true;
    if (typeof bridge.getAppVersion !== 'function') {
      queueMicrotask(() => { if (alive) setVersion('old'); });
    } else {
      bridge.getAppVersion()
        .then((v) => { if (alive) setVersion(typeof v === 'string' && v ? v : 'old'); })
        .catch(() => { if (alive) setVersion('old'); });
    }
    return () => { alive = false; };
  }, []);
  return version;
}
