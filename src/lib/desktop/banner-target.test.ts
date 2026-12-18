import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bannerTarget } from '@/lib/desktop/banner-target';

const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36';
const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

test('웹 브라우저: OS 별 설치 유도, 모바일·iPad 는 숨김', () => {
  assert.equal(bannerTarget(undefined, WIN_UA), 'win');
  assert.equal(bannerTarget(undefined, MAC_UA), 'mac');
  assert.equal(bannerTarget(undefined, IPAD_UA), '');
});

test('옛 데스크탑 앱(v7.87.0·v7.126.0 — attendance·platform 있고 messagePopup 없음): 새 버전 받기', () => {
  assert.equal(bannerTarget({ attendance: {}, platform: 'win32' }, WIN_UA), 'update-win');
  assert.equal(bannerTarget({ attendance: {}, platform: 'darwin' }, MAC_UA), 'update-mac');
  assert.equal(bannerTarget({ attendance: {}, platform: 'linux' }, ''), '');
});

test('새 데스크탑 앱(messagePopup 있음): 숨김 — UA 가 윈도우·맥이어도 설치 유도로 새지 않는다', () => {
  assert.equal(bannerTarget({ attendance: {}, platform: 'win32', messagePopup: {} }, WIN_UA), '');
  assert.equal(bannerTarget({ attendance: {}, platform: 'darwin', messagePopup: {} }, MAC_UA), '');
});
