'use strict';
// 랭킹 API 처리 (RANK-SYS-003/005/006). 저장소(store)만 바꿔서
// 브라우저 모의 서버(메모리)와 Cloudflare Worker(D1)가 같은 로직을 사용한다.
//
// store 계약 (모두 async):
//   insertParticipant(row)                     row: {id,nickname,consent_version,created_at,token_hash}
//   getParticipantByTokenHash(hash)            → row | null
//   getRunByKey(participantId, clientRunKey)   → run | null
//   insertRun(run)                             → true | false(UNIQUE 충돌)
//   getRun(id)                                 → run | null   run: {id,participant_id,client_run_key,theme_id,started_at,expires_at,status,accepted_payload_hash}
//   expireRun(id)
//   completeRun(runId, payloadHash, resultRow) → true | false(이미 결과 있음). 결과 저장과 status=completed를 원자적으로 처리
//   getResult(runId)                           → resultRow | null
//   listClearResults()                         → [{run_id,participant_id,nickname,outcome,total_score,elapsed_ms,received_at}]
//   listAdminRuns({outcome,cursor,limit})      → [{run_id,nickname,theme_id,...resultRow}] received_at DESC, run_id ASC
//
// deps: {store, now():Date, uuid():string, randomToken():string, hash(str):Promise<string>, adminToken:string|null}
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ranking-core.js'));
  else root.RankingService = factory(root.RankingCore);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core) {
  const MESSAGES = {
    INVALID_REQUEST: '요청 형식이 올바르지 않습니다.',
    INVALID_NICKNAME: '닉네임 규칙에 맞지 않습니다.',
    UNAUTHORIZED: '인증이 필요합니다.',
    FORBIDDEN: '권한이 없습니다.',
    NOT_FOUND: '대상을 찾을 수 없습니다.',
    RESULT_CONFLICT: '이미 다른 결과가 등록된 판입니다.',
    RUN_EXPIRED: '제출 시간이 만료되었습니다.',
    INVALID_RESULT: '등록할 수 없는 기록입니다.'
  };
  const STATUS = { INVALID_REQUEST: 400, INVALID_NICKNAME: 422, UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404, RESULT_CONFLICT: 409, RUN_EXPIRED: 410, INVALID_RESULT: 422 };

  const error = (code, extra) => ({ status: STATUS[code], body: { error: { code, message: MESSAGES[code], ...(extra || {}) } } });
  const ok = (status, body) => ({ status, body });
  const bearer = header => {
    const m = /^Bearer\s+(\S+)$/i.exec(header || '');
    return m ? m[1] : null;
  };
  const resultBody = r => ({ score: r.total_score, time_score: r.time_score, hp_score: r.hp_score, monster_score: r.monster_score });

  function safeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  function createService(deps) {
    const { store } = deps;
    const nowIso = () => deps.now().toISOString();

    async function participantFrom(authorization) {
      const token = bearer(authorization);
      if (!token) return null;
      return store.getParticipantByTokenHash(await deps.hash(token));
    }

    // POST /participants
    async function register(body) {
      if (!body || typeof body !== 'object') return error('INVALID_REQUEST');
      const nick = Core.normalizeNickname(body.nickname);
      if (!nick.ok) return error('INVALID_NICKNAME', { reason: nick.reason });
      if (body.consent_version !== Core.CONSENT_VERSION) return error('INVALID_REQUEST', { field: 'consent_version' });
      const token = deps.randomToken();
      const row = { id: deps.uuid(), nickname: nick.value, consent_version: body.consent_version, created_at: nowIso(), token_hash: await deps.hash(token) };
      await store.insertParticipant(row);
      return ok(201, { participant_id: row.id, nickname: row.nickname, token });
    }

    // POST /runs
    async function createRun(authorization, body) {
      const who = await participantFrom(authorization);
      if (!who) return error('UNAUTHORIZED');
      if (!body || !Core.THEME_IDS.includes(body.theme_id)) return error('INVALID_REQUEST', { field: 'theme_id' });
      if (typeof body.client_run_key !== 'string' || !Core.UUID_PATTERN.test(body.client_run_key)) return error('INVALID_REQUEST', { field: 'client_run_key' });
      const key = body.client_run_key.toLowerCase();
      const existing = await store.getRunByKey(who.id, key);
      if (existing) return ok(200, { run_id: existing.id, expires_at: existing.expires_at });
      const started = deps.now();
      const run = {
        id: deps.uuid(), participant_id: who.id, client_run_key: key, theme_id: body.theme_id,
        started_at: started.toISOString(), expires_at: new Date(started.getTime() + Core.RUN_TTL_MS).toISOString(),
        status: 'active', accepted_payload_hash: null
      };
      if (!(await store.insertRun(run))) {
        const raced = await store.getRunByKey(who.id, key);
        return ok(200, { run_id: raced.id, expires_at: raced.expires_at });
      }
      return ok(201, { run_id: run.id, expires_at: run.expires_at });
    }

    // POST /runs/{id}/result
    async function submitResult(authorization, runId, body) {
      const who = await participantFrom(authorization);
      if (!who) return error('UNAUTHORIZED');
      const run = await store.getRun(runId);
      if (!run) return error('NOT_FOUND');
      if (run.participant_id !== who.id) return error('FORBIDDEN');
      const checked = Core.validateResult(body);
      if (!checked.ok) return error('INVALID_RESULT', { field: checked.field });
      const payloadHash = await deps.hash(Core.canonicalPayload(checked.value));

      const replay = async () => {
        const fresh = await store.getRun(runId);
        if (fresh.accepted_payload_hash === payloadHash) return ok(200, resultBody(await store.getResult(runId)));
        return error('RESULT_CONFLICT');
      };
      if (run.status === 'completed') return replay();

      const now = deps.now();
      if (run.status === 'expired' || now.getTime() > Date.parse(run.expires_at)) {
        if (run.status !== 'expired') await store.expireRun(runId);
        return error('RUN_EXPIRED');
      }
      // 서버 경과 시간이 게임 시간보다 짧으면(오차 2초) 거절. 일시정지는 게임 시간에 미포함.
      const serverElapsed = now.getTime() - Date.parse(run.started_at);
      if (serverElapsed + Core.CLOCK_TOLERANCE_MS < checked.value.elapsed_ms) return error('INVALID_RESULT', { field: 'elapsed_ms' });

      const row = { run_id: runId, ...checked.value, ...Core.computeScore(checked.value), received_at: now.toISOString() };
      if (!(await store.completeRun(runId, payloadHash, row))) return replay();
      return ok(201, resultBody(row));
    }

    // GET /ranking
    async function ranking(authorization, query) {
      let limit = Core.RANKING_LIMIT_MAX;
      if (query.limit != null && query.limit !== '') {
        limit = Number(query.limit);
        if (!Number.isInteger(limit) || limit < 1 || limit > Core.RANKING_LIMIT_MAX) return error('INVALID_REQUEST', { field: 'limit' });
      }
      const who = authorization ? await participantFrom(authorization) : null;
      const rows = await store.listClearResults();
      return ok(200, Core.rankingResponse(rows, { limit, participantId: who ? who.id : null, generatedAt: nowIso() }));
    }

    // GET /admin/runs
    async function adminRuns(authorization, query) {
      const token = bearer(authorization);
      if (!token) return error('UNAUTHORIZED');
      if (!deps.adminToken || !safeEqual(token, deps.adminToken)) return error('FORBIDDEN');
      const outcome = query.outcome || null;
      if (outcome && !Core.OUTCOMES.includes(outcome)) return error('INVALID_REQUEST', { field: 'outcome' });
      let limit = Core.ADMIN_LIMIT_DEFAULT;
      if (query.limit != null && query.limit !== '') {
        limit = Number(query.limit);
        if (!Number.isInteger(limit) || limit < 1 || limit > Core.ADMIN_LIMIT_MAX) return error('INVALID_REQUEST', { field: 'limit' });
      }
      let cursor = null;
      if (query.cursor) {
        const i = String(query.cursor).indexOf('|');
        if (i < 1) return error('INVALID_REQUEST', { field: 'cursor' });
        cursor = { received_at: query.cursor.slice(0, i), run_id: query.cursor.slice(i + 1) };
      }
      const rows = await store.listAdminRuns({ outcome, cursor, limit: limit + 1 });
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return ok(200, { records: page, next_cursor: rows.length > limit && last ? last.received_at + '|' + last.run_id : null });
    }

    // HTTP 경로 매핑. req: {method, path, query:{}, authorization, body}
    async function handle(req) {
      const path = req.path.replace(/\/+$/, '') || '/';
      const q = req.query || {};
      if (req.method === 'POST' && path === '/participants') return register(req.body);
      if (req.method === 'POST' && path === '/runs') return createRun(req.authorization, req.body);
      const m = /^\/runs\/([^/]+)\/result$/.exec(path);
      if (req.method === 'POST' && m) return submitResult(req.authorization, decodeURIComponent(m[1]), req.body);
      if (req.method === 'GET' && path === '/ranking') return ranking(req.authorization, q);
      if (req.method === 'GET' && path === '/admin/runs') return adminRuns(req.authorization, q);
      return error('NOT_FOUND');
    }

    return { handle, register, createRun, submitResult, ranking, adminRuns };
  }

  return { createService, MESSAGES };
});
