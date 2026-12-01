'use strict';
// 관리자 플레이 기록 조회 (RANK-UI-004 관리자 항목, RANK-UI-006). 읽기 전용.
(function (root) {
  const C = root.RankingClient, Core = root.RankingCore, doc = root.document;
  const S = {
    'admin.title': '플레이 기록', 'admin.denied': '접근 권한이 없습니다', 'common.close': '닫기',
    'admin.outcome.all': '전체', 'admin.outcome.clear': '클리어', 'admin.outcome.death': '사망', 'admin.outcome.timeout': '시간초과',
    'admin.next': '다음 기록', 'admin.empty': '기록이 없습니다', 'rank.loading': '불러오는 중…', 'rank.refresh': '새로고침',
    'rank.error': '연결을 확인하고 다시 시도해 주세요', 'rank.refresh_failed': '갱신 실패',
    // 추가 (개발 중 구체화)
    'admin.login': '관리자 토큰', 'admin.login_btn': '로그인', 'admin.logout': '로그아웃', 'admin.select': '행을 선택하면 상세가 표시됩니다'
  };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const num = n => Number(n).toLocaleString('ko-KR');
  const $id = id => doc.getElementById(id);
  const TOKEN_KEY = 'dungeon-rank-admin-token';
  // theme-art.js의 DUNGEON_THEMES는 const라 window 속성이 아니므로 전역 이름으로 직접 참조한다.
  const themes = typeof DUNGEON_THEMES !== 'undefined' ? DUNGEON_THEMES : [];
  const themeName = id => { const t = themes.find(x => x.id === id); return t ? t.name : id; };
  const getToken = () => { try { return root.sessionStorage.getItem(TOKEN_KEY); } catch { return null; } };
  const setToken = v => { try { v ? root.sessionStorage.setItem(TOKEN_KEY, v) : root.sessionStorage.removeItem(TOKEN_KEY); } catch { /* 무시 */ } };

  const view = { outcome: '', records: [], cursor: null, loading: false, failed: false, selected: null, req: 0, denied: false };

  $id('adminMode').textContent = C.mode === 'mock' ? '로컬 모의 서버 · 이 브라우저의 모의 기록만 조회합니다. 모의 토큰은 ranking-config.js의 mockAdminToken.' : '테스트용 랭킹 서버';

  function renderLogin(message) {
    $id('adminApp').innerHTML = '<form id="adminLogin" class="rank-card admin-login"><label class="rank-field" for="ADMIN_TOKEN">' + S['admin.login'] + '<input id="ADMIN_TOKEN" type="password" autocomplete="off"></label><p class="rank-status rank-error">' + (message || '') + '</p><div class="rank-actions"><button class="rank-primary">' + S['admin.login_btn'] + '</button></div></form>';
    $id('adminLogin').onsubmit = e => { e.preventDefault(); const v = $id('ADMIN_TOKEN').value.trim(); if (!v) return; setToken(v); reload(); };
    $id('ADMIN_TOKEN').focus();
  }

  async function load(append) {
    const token = getToken(); if (!token) return renderLogin();
    const id = ++view.req; view.loading = true; render();
    const res = await C.adminRuns(token, { outcome: view.outcome || undefined, cursor: append ? view.cursor : undefined, limit: 50 });
    if (id !== view.req) return;
    view.loading = false;
    if (res.status === 401) { setToken(null); return renderLogin(); }
    if (res.status === 403) { setToken(null); return renderLogin(S['admin.denied']); }
    if (res.status === 200 && res.body) {
      view.records = append ? view.records.concat(res.body.records) : res.body.records;
      view.cursor = res.body.next_cursor; view.failed = false;
    } else view.failed = true; // 재조회 실패 시 기존 목록 유지
    render();
  }
  function reload() { view.cursor = null; view.selected = null; view.records = []; load(false); }

  function detail(r) {
    if (!r) return '<p class="rank-hint">' + S['admin.select'] + '</p>';
    return '<h3>선택 기록: ' + esc(r.nickname) + ' / ' + S['admin.outcome.' + r.outcome] + '</h3>' +
      '<p>시간 ' + Core.formatElapsed(r.elapsed_ms) + '&nbsp;&nbsp;&nbsp;남은 HP ' + r.hp_remaining + ' / ' + Core.SCORE_RULES.hero_max_hp + '</p>' +
      '<p>시간 ' + num(r.time_score) + ' + 체력 ' + num(r.hp_score) + ' + 처치 ' + num(r.monster_score) + ' = <b>' + num(r.total_score) + '점</b></p>' +
      '<p>처치: 일반 ' + r.kill_normal + ' / 엘리트 ' + r.kill_elite + ' / 보스 ' + r.kill_boss + '</p>' +
      '<p>테마: ' + esc(themeName(r.theme_id)) + '&nbsp;&nbsp;&nbsp;수신(KST) ' + Core.formatKst(r.received_at) + '</p>' +
      '<p class="rank-hint">run_id: ' + esc(r.run_id) + '</p>';
  }

  function render() {
    const opts = ['', 'clear', 'death', 'timeout'].map(o => '<option value="' + o + '"' + (o === view.outcome ? ' selected' : '') + '>' + S['admin.outcome.' + (o || 'all')] + '</option>').join('');
    let list;
    if (view.loading && !view.records.length) list = '<p class="rank-state">' + S['rank.loading'] + '</p>';
    else if (!view.records.length) list = '<p class="rank-state' + (view.failed ? ' rank-error">' + S['rank.error'] : '">' + S['admin.empty']) + '</p>';
    else list = '<div class="rank-scroll"><table class="rank-table admin-table"><thead><tr><th>닉네임</th><th>결과</th><th>점수</th><th>수신(KST)</th></tr></thead><tbody>' +
      view.records.map((r, i) => '<tr data-i="' + i + '" tabindex="0"' + (view.selected === i ? ' class="me"' : '') + '><td>' + esc(r.nickname) + '</td><td>' + S['admin.outcome.' + r.outcome] + '</td><td>' + num(r.total_score) + '</td><td>' + Core.formatKst(r.received_at).slice(5, 16) + '</td></tr>').join('') + '</tbody></table></div>';
    $id('adminApp').innerHTML =
      '<div class="rank-card admin-card"><div class="rank-actions admin-bar"><label>결과 <select id="ADMIN_FILTER"' + (view.loading ? ' disabled' : '') + '>' + opts + '</select></label><button id="ADMIN_REFRESH"' + (view.loading ? ' disabled' : '') + '>' + S['rank.refresh'] + '</button><button id="ADMIN_LOGOUT">' + S['admin.logout'] + '</button></div>' +
      (view.failed && view.records.length ? '<p class="rank-status rank-error">' + S['rank.refresh_failed'] + '</p>' : '') +
      '<div id="RUN_LIST">' + list + '</div>' +
      '<div class="rank-actions"><button id="ADMIN_NEXT"' + (!view.cursor || view.loading ? ' disabled' : '') + '>' + S['admin.next'] + '</button></div>' +
      '<div id="DETAIL" class="admin-detail">' + detail(view.records[view.selected]) + '</div></div>';
    $id('ADMIN_FILTER').onchange = e => { view.outcome = e.target.value; reload(); };
    $id('ADMIN_REFRESH').onclick = reload;
    $id('ADMIN_LOGOUT').onclick = () => { setToken(null); view.req++; renderLogin(); };
    $id('ADMIN_NEXT').onclick = () => load(true);
    doc.querySelectorAll('#RUN_LIST tr[data-i]').forEach(tr => {
      const pick = () => { view.selected = Number(tr.dataset.i); render(); };
      tr.onclick = pick; tr.onkeydown = e => { if (e.key === 'Enter') pick(); };
    });
  }

  getToken() ? reload() : renderLogin();
})(typeof globalThis !== 'undefined' ? globalThis : this);
