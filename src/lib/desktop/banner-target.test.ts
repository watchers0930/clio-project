import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bannerTarget, compareVersions, MIN_DESKTOP_VERSION } from '@/lib/desktop/banner-target';

const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36';
const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const win = { attendance: {}, platform: 'win32' };
const mac = { attendance: {}, platform: 'darwin' };

test('웹 브라우저: OS 별 설치 유도, 모바일·iPad 는 숨김', () => {
  assert.equal(bannerTarget(undefined, WIN_UA, null), 'win');
  assert.equal(bannerTarget(undefined, MAC_UA, null), 'mac');
  assert.equal(bannerTarget(undefined, IPAD_UA, null), '');
});

test('버전 통로 없는 옛 앱(v7.87.0·v7.126.0·v7.129.1)은 새 버전 받기', () => {
  assert.equal(bannerTarget(win, WIN_UA, 'old'), 'update-win');
  assert.equal(bannerTarget(mac, MAC_UA, 'old'), 'update-mac');
  assert.equal(bannerTarget({ attendance: {}, platform: 'linux' }, '', 'old'), '');
});

test('자동 업데이트 전 버전(v7.130.x)은 받기, v7.131.0 이상은 숨김 — 버전 조회 중엔 숨김(깜빡임 방지)', () => {
  assert.equal(MIN_DESKTOP_VERSION, '7.131.0');
  assert.equal(bannerTarget(win, WIN_UA, '7.130.2'), 'update-win');
  assert.equal(bannerTarget(mac, MAC_UA, '7.130.0'), 'update-mac');
  assert.equal(bannerTarget(win, WIN_UA, '7.131.0'), '');
  assert.equal(bannerTarget(win, WIN_UA, '7.140.1'), '');
  assert.equal(bannerTarget(win, WIN_UA, null), '');
});

test('버전 비교는 숫자 단위(7.130.2 < 7.131.0, 7.9 < 7.10)', () => {
  assert.ok(compareVersions('7.130.2', '7.131.0') < 0);
  assert.ok(compareVersions('7.10.0', '7.9.9') > 0);
  assert.equal(compareVersions('7.131.0', '7.131.0'), 0);
});
