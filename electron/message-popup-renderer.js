// 알림 창 화면 — 받은 값은 textContent 로만 넣는다(메시지 안의 HTML 이 실행되지 않게)
(function () {
  const api = window.messagePopup;
  const card = document.getElementById('card');
  const avatar = document.getElementById('avatar');
  const sender = document.getElementById('sender');
  const preview = document.getElementById('preview');
  const others = document.getElementById('others');
  const count = document.getElementById('count');
  const time = document.getElementById('time');
  let firstRender = true;

  api.onData((data) => {
    if (!data || typeof data !== 'object') return;
    const name = String(data.senderName || '');
    sender.textContent = name;
    avatar.textContent = Array.from(name)[0] || '?';
    preview.textContent = String(data.preview || '');
    const channels = Number(data.channels) || 0;
    others.hidden = channels <= 1;
    others.textContent = channels > 1 ? `다른 대화 ${channels - 1}개에도 새 메시지가 있습니다` : '';
    const total = Number(data.total) || 0;
    count.hidden = total <= 1;
    count.textContent = total > 99 ? '99+' : String(total);
    time.textContent = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
    // 떠 있는 창에 새 메시지가 더 오면 살짝 튀어 알린다
    if (!firstRender) {
      card.classList.remove('pulse');
      void card.offsetWidth;
      card.classList.add('pulse');
    }
    firstRender = false;
  });

  const open = () => { void api.open(); };
  const close = () => { void api.close(); };
  document.getElementById('open').addEventListener('click', open);
  document.getElementById('body').addEventListener('click', open);
  document.getElementById('close').addEventListener('click', close);
  document.getElementById('close-x').addEventListener('click', close);
})();
