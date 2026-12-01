'use strict';
// 게임 화면의 랭킹 UI (RANK-UI-001~005). game.js는 아래 훅만 호출한다.
//   RankingUI.renderEntry()        타이틀 오버레이의 #rankEntry 갱신
//   RankingUI.beforeStart()        → false면 입장 취소 (미등록 결과 포기 확인)
//   RankingUI.onStart(themeId)     입장 API로 run_id 발급 요청 (전투는 기다리지 않음)
//   RankingUI.onFinish(payload)    결과 화면의 #rankResult에 제출 UI 표시
(function (root) {
  const C = root.RankingClient, Core = root.RankingCore;
  const doc = root.document;

  // RANK-UI-003/004, RANK-TBL-005 스트링. '추가' 표시는 개발 중 추가한 키(기획서 개정 필요).
  const STRINGS = {
    'rank.title': '랭킹', 'rank.open': '랭킹 보기', 'rank.register': '참가 등록', 'rank.nickname': '닉네임',
    'rank.submit': '결과 등록', 'rank.retry': '다시 제출', 'rank.loading': '불러오는 중…', 'rank.saved': '기록을 저장했습니다',
    'rank.empty': '등록된 기록이 없습니다', 'rank.unranked': '순위 없음',
    'rank.my': '내 순위: {rank}위', 'rank.error': '연결을 확인하고 다시 시도해 주세요', 'rank.expired': '제출 시간이 만료되었습니다',
    'rank.discard': '미등록 결과를 포기하고 재도전할까요?', 'rank.consent': '닉네임·점수·클리어 시간이 공개됩니다',
    'rank.refresh': '새로고침', 'rank.back': '돌아가기', 'rank.auth': '참가 정보를 다시 확인해 주세요',
    'rank.invalid': '등록할 수 없는 기록입니다', 'rank.stale': '최근 갱신 {time}', 'rank.wait': '{seconds}초 후 다시 시도',
    'rank.nonranked': '비랭킹 플레이', 'rank.test': '테스트용 랭킹', 'common.close': '닫기',
    // 추가 (개발 중 구체화)
    'rank.player': '참가자 {name}', 'rank.mock': '로컬 모의 서버 · 이 브라우저에만 저장',
    'rank.nickname_rule': '2~12자, 한글·영문·숫자·_·- 만 사용할 수 있습니다', 'rank.join_hint': '참가 등록 후 다음 판부터 랭킹에 참여합니다',
    'rank.run_waiting': '입장 기록 확인 중…', 'rank.server_score': '서버 확정 점수 {score}점', 'rank.refresh_failed': '갱신 실패',
    'rank.reregister': '다시 등록', 'rank.col_rank': '순위', 'rank.col_name': '닉네임', 'rank.col_score': '점수', 'rank.col_time': '클리어 시간',
    'rank.consent_check': '위 내용에 동의하고 랭킹에 참여합니다', 'rank.sending': '전송 중…', 'rank.pending': '미등록 결과가 있습니다'
  };
  const t = (key, params) => STRINGS[key].replace(/\{(\w+)\}/g, (_, k) => (params && params[k] != null ? params[k] : ''));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const num = n => Number(n).toLocaleString('ko-KR');
  const $id = id => doc.getElementById(id);

  // ---------- 모달 (랭킹 / 참가 등록) ----------
  let modal = null, modalReturnFocus = null;
  function ensureModal() {
    if (modal) return modal;
    modal = doc.createElement('div');
    modal.id = 'rankModal'; modal.className = 'rank-modal hidden';
    modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = '<div class="rank-card" id="rankCard"></div>';
    (doc.querySelector('.stage') || doc.body).appendChild(modal);
    modal.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeModal(); } });
    return modal;
  }
  function openModal(html) {
    ensureModal(); modalReturnFocus = doc.activeElement;
    $id('rankCard').innerHTML = html; modal.classList.remove('hidden');
  }
  function closeModal() {
    if (!modal) return;
    modal.classList.add('hidden'); $id('rankCard').innerHTML = '';
    rankingView.req++; rankingView.open = false;
    if (modalReturnFocus && modalReturnFocus.focus) try { modalReturnFocus.focus(); } catch { /* 무시 */ }
  }

  // ---------- 랭킹 화면 (RANK-UI-004/005) ----------
  const rankingView = { open: false, req: 0, loading: false, data: null, failed: false };
  function openRanking() {
    rankingView.open = true; rankingView.data = null; rankingView.failed = false;
    openModal('');
    loadRanking();
  }
  async function loadRanking() {
    const id = ++rankingView.req;
    rankingView.loading = true; renderRanking();
    const res = await C.getRanking();
    if (id !== rankingView.req || !rankingView.open) return; // 닫았거나 새 요청이 시작됨
    rankingView.loading = false;
    if (res.status === 200 && res.body && Array.isArray(res.body.entries)) { rankingView.data = res.body; rankingView.failed = false; }
    else rankingView.failed = true; // 기존 목록 유지
    renderRanking();
  }
  function renderRanking() {
    const v = rankingView, d = v.data, me = C.getParticipant();
    let list;
    if (!d && v.loading) list = '<p class="rank-state">' + t('rank.loading') + '</p>';
    else if (!d) list = '<p class="rank-state rank-error">' + t('rank.error') + '</p>';
    else if (!d.entries.length) list = '<p class="rank-state">' + t('rank.empty') + '</p>';
    else list = '<div class="rank-scroll"><table class="rank-table"><thead><tr><th>' + t('rank.col_rank') + '</th><th>' + t('rank.col_name') + '</th><th>' + t('rank.col_score') + '</th><th>' + t('rank.col_time') + '</th></tr></thead><tbody>' +
      d.entries.map(e => '<tr' + (d.me && d.me.rank === e.rank ? ' class="me"' : '') + '><td>' + e.rank + '</td><td>' + esc(e.nickname) + '</td><td>' + num(e.total_score) + '</td><td>' + Core.formatElapsed(e.elapsed_ms) + '</td></tr>').join('') + '</tbody></table></div>';
    let mine = '';
    if (d) mine = d.me ? t('rank.my', { rank: d.me.rank }) + '&nbsp;&nbsp;' + esc(d.me.nickname) + '&nbsp;&nbsp;' + num(d.me.total_score) + '점' : '내 순위: ' + t('rank.unranked');
    else if (!me) mine = '내 순위: ' + t('rank.unranked');
    let stale = d ? t('rank.stale', { time: Core.formatKst(d.generated_at) }) : '';
    if (v.failed && d) stale += ' · <b class="rank-error">' + t('rank.refresh_failed') + '</b>';
    $id('rankCard').innerHTML =
      '<div class="rank-head"><h3>' + t('rank.title') + '</h3><span class="rank-badge">' + t('rank.test') + '</span>' + (C.mode === 'mock' ? '<span class="rank-badge mock">' + t('rank.mock') + '</span>' : '') + '</div>' +
      '<div id="RANK_LIST">' + list + '</div>' +
      '<div class="rank-my" id="MY_RANK">' + mine + '</div>' +
      '<div class="rank-stale">' + stale + '</div>' +
      '<div class="rank-actions"><button id="REFRESH_BTN"' + (v.loading ? ' disabled' : '') + '>' + t('rank.refresh') + '</button><button id="CLOSE_BTN">' + t('rank.back') + '</button></div>';
    $id('REFRESH_BTN').onclick = loadRanking;
    $id('CLOSE_BTN').onclick = closeModal;
  }

  // ---------- 참가 등록 (RANK-UI-001/002) ----------
  const registerView = { sending: false, message: '' };
  function openRegister() {
    registerView.sending = false; registerView.message = '';
    openModal(
      '<div class="rank-head"><h3>' + t('rank.register') + '</h3><span class="rank-badge">' + t('rank.test') + '</span></div>' +
      '<label class="rank-field" for="NICK_INPUT">' + t('rank.nickname') + '<input id="NICK_INPUT" autocomplete="off" maxlength="24" spellcheck="false"></label>' +
      '<p class="rank-hint">' + t('rank.nickname_rule') + '</p>' +
      '<p class="rank-consent">' + t('rank.consent') + '</p>' +
      '<label class="rank-check"><input type="checkbox" id="CONSENT_CHECK"> ' + t('rank.consent_check') + '</label>' +
      '<p class="rank-status" id="REGISTER_STATUS" role="status"></p>' +
      '<div class="rank-actions"><button id="REGISTER_BTN" class="rank-primary" disabled>' + t('rank.register') + '</button><button id="CLOSE_BTN">' + t('common.close') + '</button></div>');
    const input = $id('NICK_INPUT'), check = $id('CONSENT_CHECK');
    input.oninput = check.onchange = updateRegister;
    input.onkeydown = e => { if (e.key === 'Enter' && !$id('REGISTER_BTN').disabled) doRegister(); };
    $id('REGISTER_BTN').onclick = doRegister;
    $id('CLOSE_BTN').onclick = closeModal;
    updateRegister(); input.focus();
  }
  function updateRegister() {
    const input = $id('NICK_INPUT'); if (!input) return;
    const nick = Core.normalizeNickname(input.value);
    $id('REGISTER_BTN').disabled = !nick.ok || !$id('CONSENT_CHECK').checked || registerView.sending;
    $id('REGISTER_STATUS').textContent = registerView.message || (input.value && !nick.ok ? t('rank.nickname_rule') : '');
  }
  async function doRegister() {
    registerView.sending = true; registerView.message = t('rank.sending'); updateRegister();
    const res = await C.register($id('NICK_INPUT').value, Core.CONSENT_VERSION);
    if (!$id('NICK_INPUT')) return; // 닫힘
    registerView.sending = false;
    if (res.status === 201) { closeModal(); renderEntry(); refreshResult(); return; }
    registerView.message = res.status === 422 ? t('rank.nickname_rule') : res.status === 429 && res.retryAfter ? t('rank.wait', { seconds: res.retryAfter }) : t('rank.error');
    updateRegister();
  }

  // ---------- 타이틀 진입 ----------
  function renderEntry() {
    const box = $id('rankEntry'); if (!box) return;
    const p = C.getParticipant();
    box.innerHTML =
      '<div class="rank-entry-row">' + (p ? '<span class="rank-player">' + esc(t('rank.player', { name: p.nickname })) + '</span>' : '<button id="ENTRY_REGISTER_BTN">' + t('rank.register') + '</button>') +
      '<button id="RANK_BTN">' + t('rank.open') + '</button></div>' +
      '<small>' + (p ? '' : t('rank.join_hint') + ' · ') + (C.mode === 'mock' ? t('rank.mock') : t('rank.test')) + '</small>';
    $id('RANK_BTN').onclick = openRanking;
    if (!p) $id('ENTRY_REGISTER_BTN').onclick = openRegister;
    // 새로고침 등으로 결과 화면을 벗어나도 세션에 보관된 미전송 결과 1개는 타이틀에서 제출할 수 있다.
    const pending = C.getPending();
    if (pending && p) {
      box.insertAdjacentHTML('beforeend', '<div id="rankResult" class="rank-result"></div>');
      if (!result) { play = { status: 'ok', run: { run_id: pending.run_id } }; result = { payload: pending.payload, phase: 'ready' }; }
      refreshResult();
    }
  }

  // ---------- 판 진행과 결과 제출 (RANK-SYS-003/006, RANK-UI-002) ----------
  let play = null;   // {key, status:'pending'|'ok'|'failed'|'auth'|'unregistered', run}
  let result = null; // {payload, phase, score, retryAt, message}

  function beforeStart() {
    const pending = C.getPending();
    if (pending && result && result.phase === 'submitting') return false;
    if (pending) {
      if (!root.confirm(t('rank.discard'))) return false;
      C.clearPending();
    }
    return true;
  }

  function onStart(themeId) {
    result = null;
    if (!C.getParticipant()) { play = { status: 'unregistered' }; return; }
    const current = play = { key: C.newRunKey(), status: 'pending', run: null };
    C.createRun(themeId, current.key).then(res => {
      if (play !== current) return;
      if ((res.status === 201 || res.status === 200) && res.body && res.body.run_id) { current.status = 'ok'; current.run = res.body; }
      else current.status = res.status === 401 ? 'auth' : 'failed';
      if (result && result.phase === 'waiting') settleResult();
    });
  }

  function onFinish(payload) {
    result = { payload, phase: 'waiting' };
    settleResult();
  }

  function settleResult() {
    if (!result) return;
    if (!play || play.status === 'unregistered' || play.status === 'failed') result.phase = 'nonranked';
    else if (play.status === 'auth') result.phase = 'auth';
    else if (play.status === 'pending') result.phase = 'waiting';
    else { result.phase = 'ready'; C.setPending({ run_id: play.run.run_id, payload: result.payload }); }
    refreshResult();
  }

  async function submit() {
    if (!result || !play || !play.run || (result.phase !== 'ready' && result.phase !== 'failed')) return;
    result.phase = 'submitting'; refreshResult();
    const res = await C.submitResult(play.run.run_id, result.payload);
    if (!result) return;
    if (res.status === 201 || res.status === 200) { result.phase = 'saved'; result.score = res.body; C.clearPending(); }
    else if (res.network) result.phase = 'failed';
    else if (res.status === 429) {
      result.phase = 'wait'; const sec = res.retryAfter || 5; result.retrySec = sec;
      setTimeout(() => { if (result && result.phase === 'wait') { result.phase = 'failed'; refreshResult(); } }, sec * 1000);
    }
    else if (res.status === 401) result.phase = 'auth';
    else if (res.status === 410) { result.phase = 'expired'; C.clearPending(); }
    else { result.phase = 'rejected'; C.clearPending(); } // 403·409·422 등: 재전송 중단
    refreshResult();
  }

  function refreshResult() {
    const box = $id('rankResult');
    const retryGame = $id('start');
    if (retryGame && result) retryGame.disabled = result.phase === 'submitting';
    if (!box || !result) return;
    const ph = result.phase;
    let status = '', submitBtn = '', extra = '';
    if (ph === 'nonranked') { status = t('rank.nonranked') + (play && play.status === 'unregistered' ? ' · ' + t('rank.join_hint') : ''); if (!C.getParticipant()) extra = '<button id="RESULT_REGISTER_BTN">' + t('rank.register') + '</button>'; }
    else if (ph === 'waiting') status = t('rank.run_waiting');
    else if (ph === 'ready') { if (box.closest('#rankEntry')) status = t('rank.pending'); submitBtn ='<button id="SUBMIT_BTN" class="rank-primary">' + t('rank.submit') + '</button>'; }
    else if (ph === 'submitting') { status = t('rank.sending'); submitBtn = '<button id="SUBMIT_BTN" class="rank-primary" disabled>' + t('rank.submit') + '</button>'; }
    else if (ph === 'failed') { status = t('rank.error'); submitBtn = '<button id="SUBMIT_BTN" class="rank-primary">' + t('rank.retry') + '</button>'; }
    else if (ph === 'wait') { status = t('rank.wait', { seconds: result.retrySec }); submitBtn = '<button id="SUBMIT_BTN" class="rank-primary" disabled>' + t('rank.retry') + '</button>'; }
    else if (ph === 'saved') status = t('rank.saved') + ' · ' + t('rank.server_score', { score: num(result.score.score) });
    else if (ph === 'expired') status = t('rank.expired');
    else if (ph === 'rejected') status = t('rank.invalid');
    else if (ph === 'auth') { status = t('rank.auth'); extra = '<button id="RESULT_REREGISTER_BTN">' + t('rank.reregister') + '</button>'; }
    const onTitle = !!box.closest('#rankEntry'); // 타이틀에는 이미 RANK_BTN이 있음
    box.innerHTML = '<p class="rank-status" id="STATUS_TEXT" role="status">' + status + '</p><div class="rank-actions">' + submitBtn + extra + (onTitle ? '' : '<button id="RESULT_RANK_BTN">' + t('rank.open') + '</button>') + '</div>';
    if ($id('SUBMIT_BTN')) $id('SUBMIT_BTN').onclick = submit;
    if ($id('RESULT_REGISTER_BTN')) $id('RESULT_REGISTER_BTN').onclick = openRegister;
    if ($id('RESULT_REREGISTER_BTN')) $id('RESULT_REREGISTER_BTN').onclick = () => { C.clearParticipant(); C.clearPending(); openRegister(); };
    if ($id('RESULT_RANK_BTN')) $id('RESULT_RANK_BTN').onclick = openRanking;
  }

  root.RankingUI = { renderEntry, beforeStart, onStart, onFinish, openRanking, openRegister, closeModal, strings: STRINGS, _state: () => ({ play, result }) };
})(typeof globalThis !== 'undefined' ? globalThis : this);
