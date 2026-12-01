'use strict';
// 브라우저 랭킹 클라이언트. 모의 서버(같은 브라우저 안)와 실제 HTTP 서버를 같은 방식으로 호출한다.
// 응답: {status, body, retryAfter}. 통신 실패·10초 초과는 {status:0, network:true}.
(function (root) {
  const config = root.RANKING_CONFIG || { apiBase: '' };
  const apiBase = String(config.apiBase || '').replace(/\/+$/, '');
  const mode = apiBase ? 'server' : 'mock';
  const TIMEOUT_MS = 10000;
  const PARTICIPANT_KEY = 'dungeon-rank-participant:' + (apiBase || 'mock');
  const PENDING_KEY = 'dungeon-rank-pending';
  const MOCK_DB_KEY = 'dungeon-rank-mock-db';

  const storage = {
    get(area, key) { try { const v = root[area].getItem(key); return v ? JSON.parse(v) : null; } catch { return null; } },
    set(area, key, value) { try { root[area].setItem(key, JSON.stringify(value)); } catch { /* 저장소 차단 시 세션 유지 불가 */ } },
    remove(area, key) { try { root[area].removeItem(key); } catch { /* 무시 */ } }
  };

  function hex(bytes) { return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''); }
  function randomBytes(n) { const a = new Uint8Array(n); root.crypto.getRandomValues(a); return a; }
  function uuid() {
    if (root.crypto && typeof root.crypto.randomUUID === 'function') return root.crypto.randomUUID();
    const b = randomBytes(16); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const h = hex(b); return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  // 모의 서버: 실제 서버와 같은 RankingService를 localStorage 저장소로 실행한다.
  let mockService = null;
  function getMockService() {
    if (mockService) return mockService;
    const store = root.RankingMemoryStore.createMemoryStore({
      load: () => storage.get('localStorage', MOCK_DB_KEY),
      save: db => storage.set('localStorage', MOCK_DB_KEY, db)
    });
    mockService = root.RankingService.createService({
      store,
      now: () => new Date(),
      uuid,
      randomToken: () => hex(randomBytes(32)),
      hash: async text => {
        if (root.crypto && root.crypto.subtle) return hex(new Uint8Array(await root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
        let h = 2166136261; for (const ch of text) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return 'fnv' + h.toString(16);
      },
      adminToken: config.mockAdminToken || null
    });
    return mockService;
  }

  async function request(method, path, { body, token, query } = {}) {
    const qs = query ? Object.entries(query).filter(([, v]) => v != null && v !== '').map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&') : '';
    const authorization = token ? 'Bearer ' + token : null;
    if (mode === 'mock') {
      await new Promise(r => setTimeout(r, 120));
      try {
        const res = await getMockService().handle({ method, path, query: query || {}, authorization, body: body ? JSON.parse(JSON.stringify(body)) : undefined });
        return { status: res.status, body: res.body };
      } catch { return { status: 0, network: true }; }
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => controller && controller.abort(), TIMEOUT_MS);
    try {
      const headers = { Accept: 'application/json' };
      if (body) headers['Content-Type'] = 'application/json';
      if (authorization) headers.Authorization = authorization;
      const res = await fetch(apiBase + path + (qs ? '?' + qs : ''), { method, headers, body: body ? JSON.stringify(body) : undefined, signal: controller ? controller.signal : undefined });
      let data = null; try { data = await res.json(); } catch { data = null; }
      const retryAfter = Number(res.headers.get('Retry-After')) || null;
      return { status: res.status, body: data, retryAfter };
    } catch { return { status: 0, network: true }; }
    finally { clearTimeout(timer); }
  }

  const client = {
    mode,
    newRunKey: uuid,
    getParticipant: () => storage.get('localStorage', PARTICIPANT_KEY),
    clearParticipant: () => storage.remove('localStorage', PARTICIPANT_KEY),
    async register(nickname, consentVersion) {
      const res = await request('POST', '/participants', { body: { nickname, consent_version: consentVersion } });
      if (res.status === 201 && res.body && res.body.token) storage.set('localStorage', PARTICIPANT_KEY, { participant_id: res.body.participant_id, nickname: res.body.nickname, token: res.body.token });
      return res;
    },
    createRun(themeId, clientRunKey) {
      const p = client.getParticipant();
      return request('POST', '/runs', { token: p && p.token, body: { theme_id: themeId, client_run_key: clientRunKey } });
    },
    submitResult(runId, payload) {
      const p = client.getParticipant();
      return request('POST', '/runs/' + encodeURIComponent(runId) + '/result', { token: p && p.token, body: payload });
    },
    getRanking() {
      const p = client.getParticipant();
      return request('GET', '/ranking', { token: p && p.token, query: { limit: 100 } });
    },
    adminRuns(adminToken, { outcome, cursor, limit } = {}) {
      return request('GET', '/admin/runs', { token: adminToken, query: { outcome, cursor, limit } });
    },
    // 미전송 결과 1개를 세션 저장소에 보관 (RANK-SYS-006)
    getPending: () => storage.get('sessionStorage', PENDING_KEY),
    setPending: v => storage.set('sessionStorage', PENDING_KEY, v),
    clearPending: () => storage.remove('sessionStorage', PENDING_KEY)
  };
  root.RankingClient = client;
})(typeof globalThis !== 'undefined' ? globalThis : this);
