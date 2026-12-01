// Cloudflare D1 저장소. ranking-service.js의 store 계약을 구현한다.
const isUnique = e => /UNIQUE|PRIMARY KEY|constraint/i.test(String(e && (e.message || e.cause || e)));

export function createD1Store(db) {
  return {
    async insertParticipant(p) {
      await db.prepare('INSERT INTO participants (id, nickname, consent_version, created_at, token_hash) VALUES (?, ?, ?, ?, ?)')
        .bind(p.id, p.nickname, p.consent_version, p.created_at, p.token_hash).run();
    },
    async getParticipantByTokenHash(hash) {
      return db.prepare('SELECT id, nickname, consent_version, created_at FROM participants WHERE token_hash = ?').bind(hash).first();
    },
    async getRunByKey(pid, key) {
      return db.prepare('SELECT * FROM runs WHERE participant_id = ? AND client_run_key = ?').bind(pid, key).first();
    },
    async insertRun(r) {
      try {
        await db.prepare('INSERT INTO runs (id, participant_id, client_run_key, theme_id, started_at, expires_at, status, accepted_payload_hash) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)')
          .bind(r.id, r.participant_id, r.client_run_key, r.theme_id, r.started_at, r.expires_at, r.status).run();
        return true;
      } catch (e) { if (isUnique(e)) return false; throw e; }
    },
    async getRun(id) { return db.prepare('SELECT * FROM runs WHERE id = ?').bind(id).first(); },
    async expireRun(id) { await db.prepare("UPDATE runs SET status = 'expired' WHERE id = ? AND status = 'active'").bind(id).run(); },
    // 결과 INSERT와 runs 완료 처리를 batch(트랜잭션)로 묶는다. run_results PK 충돌이면 false.
    async completeRun(runId, hash, x) {
      try {
        await db.batch([
          db.prepare('INSERT INTO run_results (run_id, outcome, elapsed_ms, hp_remaining, kill_normal, kill_elite, kill_boss, time_score, hp_score, monster_score, total_score, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .bind(runId, x.outcome, x.elapsed_ms, x.hp_remaining, x.kill_normal, x.kill_elite, x.kill_boss, x.time_score, x.hp_score, x.monster_score, x.total_score, x.received_at),
          db.prepare("UPDATE runs SET status = 'completed', accepted_payload_hash = ? WHERE id = ? AND status = 'active'").bind(hash, runId)
        ]);
        return true;
      } catch (e) { if (isUnique(e)) return false; throw e; }
    },
    async getResult(runId) { return db.prepare('SELECT * FROM run_results WHERE run_id = ?').bind(runId).first(); },
    async listClearResults() {
      const { results } = await db.prepare(
        "SELECT rr.run_id, r.participant_id, p.nickname, rr.outcome, rr.total_score, rr.elapsed_ms, rr.received_at FROM run_results rr JOIN runs r ON r.id = rr.run_id JOIN participants p ON p.id = r.participant_id WHERE rr.outcome = 'clear'"
      ).all();
      return results;
    },
    async listAdminRuns({ outcome, cursor, limit }) {
      const where = [], args = [];
      if (outcome) { where.push('rr.outcome = ?'); args.push(outcome); }
      if (cursor) { where.push('(rr.received_at < ? OR (rr.received_at = ? AND rr.run_id > ?))'); args.push(cursor.received_at, cursor.received_at, cursor.run_id); }
      const sql = 'SELECT rr.*, p.nickname, r.theme_id FROM run_results rr JOIN runs r ON r.id = rr.run_id JOIN participants p ON p.id = r.participant_id' +
        (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY rr.received_at DESC, rr.run_id ASC LIMIT ?';
      const { results } = await db.prepare(sql).bind(...args, limit).all();
      return results;
    }
  };
}
