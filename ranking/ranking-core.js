'use strict';
// 랭킹 공통 규칙 (RANK-SYS-001/002/004, RANK-TBL-003/004/005).
// 브라우저(전역 RankingCore), Node 검사, Cloudflare Worker가 같은 파일을 사용한다.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RankingCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // RANK-TBL-004 score_rules 'current'. 값 변경 전 기존 기록 처리 정책을 먼저 확정한다.
  const SCORE_RULES = Object.freeze({
    id: 'current', limit_ms: 180000, time_max: 5000, hp_max: 4000, hero_max_hp: 320,
    kill_points: Object.freeze([100, 200, 300])
  });
  const MAX_ELAPSED_MS = 180040;          // 마지막 프레임(dt 최대 0.04초) 포함 상한
  const KILL_LIMITS = Object.freeze([3, 2, 1]);
  const OUTCOMES = Object.freeze(['clear', 'death', 'timeout']);
  // theme-art.js DUNGEON_THEMES의 id와 같아야 한다(ranking.spec.js에서 검사).
  const THEME_IDS = Object.freeze(['royal', 'forest', 'frost', 'ember', 'dunes', 'abyss', 'astral']);
  const CONSENT_VERSION = 'consent-1';
  const RUN_TTL_MS = 24 * 60 * 60 * 1000;
  const CLOCK_TOLERANCE_MS = 2000;
  const RANKING_LIMIT_MAX = 100;
  const ADMIN_LIMIT_DEFAULT = 50;
  const ADMIN_LIMIT_MAX = 100;
  const NICK_PATTERN = /^[\p{L}\p{N}_-]+$/u;
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  // RANK-SYS-001: NFC 정규화 → trim → 2~12 코드포인트, 문자·숫자·_·- 만 허용.
  function normalizeNickname(input) {
    if (typeof input !== 'string') return { ok: false, reason: 'type' };
    const value = input.normalize('NFC').trim();
    const length = Array.from(value).length;
    if (length < 2 || length > 12) return { ok: false, reason: 'length', value };
    if (!NICK_PATTERN.test(value)) return { ok: false, reason: 'chars', value };
    return { ok: true, value };
  }

  const isInt = v => typeof v === 'number' && Number.isInteger(v);

  // RANK-SYS-004 / RANK-TBL-003 입력 경계. 실패 시 첫 위반 필드를 돌려준다.
  function validateResult(p) {
    const fail = field => ({ ok: false, field });
    if (!p || typeof p !== 'object') return fail('body');
    const { outcome, elapsed_ms: ms, hp_remaining: hp, kill_normal: kn, kill_elite: ke, kill_boss: kb } = p;
    if (!OUTCOMES.includes(outcome)) return fail('outcome');
    if (!isInt(ms) || ms < 0 || ms > MAX_ELAPSED_MS) return fail('elapsed_ms');
    if (!isInt(hp) || hp < 0 || hp > SCORE_RULES.hero_max_hp) return fail('hp_remaining');
    const kills = [kn, ke, kb];
    for (let i = 0; i < 3; i++) if (!isInt(kills[i]) || kills[i] < 0 || kills[i] > KILL_LIMITS[i]) return fail(['kill_normal', 'kill_elite', 'kill_boss'][i]);
    if (ke > 0 && kn !== 3) return fail('kill_elite');
    if (kb > 0 && ke !== 2) return fail('kill_boss');
    if (outcome === 'clear') {
      if (ms >= SCORE_RULES.limit_ms) return fail('elapsed_ms');
      if (hp <= 0) return fail('hp_remaining');
      if (kn !== 3 || ke !== 2 || kb !== 1) return fail('kills');
    } else if (outcome === 'timeout') {
      if (ms < SCORE_RULES.limit_ms) return fail('elapsed_ms');
      if (hp < 1) return fail('hp_remaining');
    } else if (hp !== 0) return fail('hp_remaining');
    return { ok: true, value: { outcome, elapsed_ms: ms, hp_remaining: hp, kill_normal: kn, kill_elite: ke, kill_boss: kb } };
  }

  // RANK-SYS-004 점수 공식. 양수 .5는 올림(Math.round).
  function computeScore(r) {
    const R = SCORE_RULES, clear = r.outcome === 'clear';
    const time_score = clear ? Math.round(R.time_max * (R.limit_ms - r.elapsed_ms) / R.limit_ms) : 0;
    const hp_score = clear ? Math.round(R.hp_max * r.hp_remaining / R.hero_max_hp) : 0;
    const monster_score = r.kill_normal * R.kill_points[0] + r.kill_elite * R.kill_points[1] + r.kill_boss * R.kill_points[2];
    return { time_score, hp_score, monster_score, total_score: time_score + hp_score + monster_score };
  }

  // 중복 제출 비교용 정규화 문자열(필드 순서 고정).
  function canonicalPayload(r) {
    return JSON.stringify([r.outcome, r.elapsed_ms, r.hp_remaining, r.kill_normal, r.kill_elite, r.kill_boss]);
  }

  // RANK-SYS-002 정렬: 점수 내림차순 → elapsed_ms 오름차순 → received_at 오름차순 → run_id 사전순.
  function compareEntries(a, b) {
    if (a.total_score !== b.total_score) return b.total_score - a.total_score;
    if (a.elapsed_ms !== b.elapsed_ms) return a.elapsed_ms - b.elapsed_ms;
    if (a.received_at !== b.received_at) return a.received_at < b.received_at ? -1 : 1;
    return a.run_id < b.run_id ? -1 : a.run_id > b.run_id ? 1 : 0;
  }

  // RANK-TBL-005 대표 기록: 승인된 clear만, participant_id별 정렬 첫 기록.
  function buildStandings(clearRows) {
    const best = new Map();
    for (const row of clearRows) {
      if (row.outcome && row.outcome !== 'clear') continue;
      const cur = best.get(row.participant_id);
      if (!cur || compareEntries(row, cur) < 0) best.set(row.participant_id, row);
    }
    return Array.from(best.values()).sort(compareEntries).map((row, i) => ({ ...row, rank: i + 1 }));
  }

  // 공개 projection: rank, nickname, total_score, elapsed_ms만.
  function publicEntry(row) {
    return { rank: row.rank, nickname: row.nickname, total_score: row.total_score, elapsed_ms: row.elapsed_ms };
  }

  function rankingResponse(clearRows, { limit = RANKING_LIMIT_MAX, participantId = null, generatedAt } = {}) {
    const standings = buildStandings(clearRows);
    const mine = participantId ? standings.find(r => r.participant_id === participantId) : null;
    return {
      entries: standings.slice(0, limit).map(publicEntry),
      generated_at: generatedAt,
      me: participantId ? (mine ? publicEntry(mine) : null) : null
    };
  }

  // 표시 형식 (RANK-UI-003): mm:ss.SSS
  function formatElapsed(ms) {
    const m = Math.floor(ms / 60000), s = Math.floor(ms % 60000 / 1000), r = ms % 1000;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(r).padStart(3, '0');
  }

  // KST YYYY-MM-DD HH:mm:ss
  function formatKst(iso) {
    const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000);
    if (Number.isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 19).replace('T', ' ');
  }

  return {
    SCORE_RULES, MAX_ELAPSED_MS, KILL_LIMITS, OUTCOMES, THEME_IDS, CONSENT_VERSION, RUN_TTL_MS,
    CLOCK_TOLERANCE_MS, RANKING_LIMIT_MAX, ADMIN_LIMIT_DEFAULT, ADMIN_LIMIT_MAX, UUID_PATTERN,
    normalizeNickname, validateResult, computeScore, canonicalPayload, compareEntries,
    buildStandings, publicEntry, rankingResponse, formatElapsed, formatKst
  };
});
