'use strict';
// 메모리 저장소: 브라우저 모의 서버와 자동 검사용. 실제 서비스는 server/의 D1 저장소를 사용한다.
// persist {load():object|null, save(object)}를 주면 변경 때마다 통째로 저장한다(모의 모드: localStorage).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RankingMemoryStore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function createMemoryStore(persist) {
    let db = { participants: [], runs: [], results: [] };
    try {
      const loaded = persist && persist.load();
      if (loaded && Array.isArray(loaded.participants) && Array.isArray(loaded.runs) && Array.isArray(loaded.results)) db = loaded;
    } catch { /* 손상된 모의 데이터는 무시하고 새로 시작 */ }
    const save = () => { try { persist && persist.save(db); } catch { /* 저장 실패는 모의 모드에서 무시 */ } };
    const copy = v => (v == null ? null : JSON.parse(JSON.stringify(v)));
    const runById = id => db.runs.find(r => r.id === id);
    const participantById = id => db.participants.find(p => p.id === id);

    return {
      async insertParticipant(row) { db.participants.push(copy(row)); save(); },
      async getParticipantByTokenHash(hash) { return copy(db.participants.find(p => p.token_hash === hash) || null); },
      async getRunByKey(pid, key) { return copy(db.runs.find(r => r.participant_id === pid && r.client_run_key === key) || null); },
      async insertRun(run) {
        if (db.runs.some(r => r.participant_id === run.participant_id && r.client_run_key === run.client_run_key)) return false;
        db.runs.push(copy(run)); save(); return true;
      },
      async getRun(id) { return copy(runById(id) || null); },
      async expireRun(id) { const r = runById(id); if (r && r.status === 'active') { r.status = 'expired'; save(); } },
      async completeRun(runId, hash, row) {
        const r = runById(runId);
        if (!r || r.status !== 'active' || db.results.some(x => x.run_id === runId)) return false;
        db.results.push(copy(row)); r.status = 'completed'; r.accepted_payload_hash = hash; save(); return true;
      },
      async getResult(runId) { return copy(db.results.find(x => x.run_id === runId) || null); },
      async listClearResults() {
        return db.results.filter(x => x.outcome === 'clear').map(x => {
          const run = runById(x.run_id), p = participantById(run.participant_id);
          return { run_id: x.run_id, participant_id: p.id, nickname: p.nickname, outcome: x.outcome, total_score: x.total_score, elapsed_ms: x.elapsed_ms, received_at: x.received_at };
        });
      },
      async listAdminRuns({ outcome, cursor, limit }) {
        return db.results
          .filter(x => !outcome || x.outcome === outcome)
          .filter(x => !cursor || x.received_at < cursor.received_at || (x.received_at === cursor.received_at && x.run_id > cursor.run_id))
          .sort((a, b) => (a.received_at !== b.received_at ? (a.received_at < b.received_at ? 1 : -1) : (a.run_id < b.run_id ? -1 : 1)))
          .slice(0, limit)
          .map(x => { const run = runById(x.run_id), p = participantById(run.participant_id); return { run_id: x.run_id, nickname: p.nickname, theme_id: run.theme_id, ...copy(x) }; });
      },
      _dump() { return copy(db); }
    };
  }
  return { createMemoryStore };
});
