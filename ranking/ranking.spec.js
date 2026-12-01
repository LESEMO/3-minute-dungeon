'use strict';
// 랭킹 자동 검사 (RANK-SYS-007 검증 사례 + 경계값). Node(ranking.test.cjs)와 브라우저(ranking.test.html)가 공유한다.
// env: {assert:{equal,deepEqual,ok}, Core, Service, MemoryStore, themeIds:string[]|null, log(msg)}
async function runRankingSpec(env) {
  const { assert, Core, Service, MemoryStore, log } = env;
  let passed = 0;
  async function check(name, fn) { await fn(); passed++; log('PASS ' + name); }

  function setup(adminToken = 'admin-secret') {
    let n = 0, t = Date.parse('2026-12-01T00:00:00.000Z');
    const store = MemoryStore.createMemoryStore();
    const clock = { advance(ms) { t += ms; }, set(iso) { t = Date.parse(iso); } };
    const svc = Service.createService({
      store, adminToken,
      now: () => new Date(t),
      uuid: () => '00000000-0000-4000-8000-' + String(++n).padStart(12, '0'),
      randomToken: () => 'token-' + (++n),
      hash: async s => 'h:' + s
    });
    const call = (method, path, { token, body, query } = {}) => svc.handle({ method, path, query: query || {}, authorization: token ? 'Bearer ' + token : null, body });
    let key = 0;
    const api = {
      store, clock, call,
      async join(nickname) { const r = await call('POST', '/participants', { body: { nickname, consent_version: Core.CONSENT_VERSION } }); assert.equal(r.status, 201); return r.body; },
      async run(p, theme = 'royal') { const r = await call('POST', '/runs', { token: p.token, body: { theme_id: theme, client_run_key: 'aaaaaaaa-0000-4000-8000-' + String(++key).padStart(12, '0') } }); assert.equal(r.status, 201); return r.body.run_id; },
      submit(p, runId, payload) { return call('POST', '/runs/' + runId + '/result', { token: p.token, body: payload }); },
      async play(p, payload, theme) { const id = await api.run(p, theme); clock.advance(payload.elapsed_ms + 500); const r = await api.submit(p, id, payload); return { id, r }; },
      ranking(p) { return call('GET', '/ranking', { token: p && p.token }); }
    };
    return api;
  }
  const clear = (ms, hp) => ({ outcome: 'clear', elapsed_ms: ms, hp_remaining: hp, kill_normal: 3, kill_elite: 2, kill_boss: 1 });

  await check('nickname rules: NFC·trim·2~12 code points·allowed chars', async () => {
    assert.deepEqual(Core.normalizeNickname('  용사01 '), { ok: true, value: '용사01' });
    assert.equal(Core.normalizeNickname('가').ok, false);
    assert.equal(Core.normalizeNickname('가나다라마바사아자차카타').ok, true);
    assert.equal(Core.normalizeNickname('가나다라마바사아자차카타파').ok, false);
    assert.equal(Core.normalizeNickname('a b').ok, false);
    assert.equal(Core.normalizeNickname('<b>x</b>').ok, false);
    assert.equal(Core.normalizeNickname('hero_-9').ok, true);
    assert.equal(Core.normalizeNickname('각각').value, '각각'); // 조합형 → NFC 2자
  });

  await check('score formula and boundaries (SYS-004)', async () => {
    assert.deepEqual(Core.computeScore(clear(90000, 256)), { time_score: 2500, hp_score: 3200, monster_score: 1000, total_score: 6700 });
    assert.equal(Core.computeScore(clear(0, 320)).total_score, 10000);
    assert.equal(Core.computeScore({ outcome: 'death', elapsed_ms: 50000, hp_remaining: 0, kill_normal: 3, kill_elite: 0, kill_boss: 0 }).total_score, 300);
    assert.equal(Core.computeScore({ outcome: 'timeout', elapsed_ms: 180040, hp_remaining: 100, kill_normal: 3, kill_elite: 2, kill_boss: 0 }).total_score, 700);
    const v = p => Core.validateResult(p).ok;
    assert.ok(v(clear(179999, 1)));
    assert.equal(v(clear(180000, 1)), false);
    assert.equal(v(clear(1000, 0)), false);
    assert.equal(v({ ...clear(1000, 10), kill_boss: 0 }), false);
    assert.equal(v({ outcome: 'timeout', elapsed_ms: 179999, hp_remaining: 5, kill_normal: 0, kill_elite: 0, kill_boss: 0 }), false);
    assert.ok(v({ outcome: 'timeout', elapsed_ms: 180000, hp_remaining: 5, kill_normal: 0, kill_elite: 0, kill_boss: 0 }));
    assert.equal(v({ outcome: 'timeout', elapsed_ms: 180041, hp_remaining: 5, kill_normal: 0, kill_elite: 0, kill_boss: 0 }), false);
    assert.equal(v({ outcome: 'death', elapsed_ms: 100, hp_remaining: 1, kill_normal: 0, kill_elite: 0, kill_boss: 0 }), false);
    assert.equal(v({ outcome: 'death', elapsed_ms: 100, hp_remaining: 0, kill_normal: 2, kill_elite: 1, kill_boss: 0 }), false);
    assert.equal(v({ outcome: 'death', elapsed_ms: 1.5, hp_remaining: 0, kill_normal: 0, kill_elite: 0, kill_boss: 0 }), false);
    assert.equal(v({ outcome: 'death', elapsed_ms: '100', hp_remaining: 0, kill_normal: 0, kill_elite: 0, kill_boss: 0 }), false);
    assert.equal(Core.formatElapsed(90000), '01:30.000');
    assert.equal(Core.formatElapsed(108123), '01:48.123');
    assert.equal(Core.formatKst('2026-12-01T00:00:00.000Z'), '2026-12-01 09:00:00');
  });

  if (env.themeIds) await check('ranking theme ids match DUNGEON_THEMES', async () => assert.deepEqual(env.themeIds, Array.from(Core.THEME_IDS)));

  await check('90s/HP256 clear = 6,700 and identical resend keeps one row (SYS-007 #1)', async () => {
    const a = setup(), p = await a.join('용사01');
    const { id, r } = await a.play(p, clear(90000, 256));
    assert.equal(r.status, 201); assert.deepEqual(r.body, { score: 6700, time_score: 2500, hp_score: 3200, monster_score: 1000 });
    const again = await a.submit(p, id, clear(90000, 256));
    assert.equal(again.status, 200); assert.deepEqual(again.body, r.body);
    assert.equal(a.store._dump().results.length, 1);
  });

  await check('tie break: score → elapsed → received_at → run_id, consecutive ranks (SYS-007 #2)', async () => {
    const a = setup(), p1 = await a.join('aa'), p2 = await a.join('bb'), p3 = await a.join('cc');
    // 같은 점수: 시간 점수 반올림이 같도록 18ms 차이
    const s1 = Core.computeScore(clear(90018, 256)).total_score, s2 = Core.computeScore(clear(90000, 256)).total_score;
    assert.equal(s1, s2);
    await a.play(p1, clear(90018, 256));
    await a.play(p2, clear(90000, 256));
    await a.play(p3, clear(90000, 256));
    const r = await a.ranking();
    assert.deepEqual(r.body.entries.map(e => [e.rank, e.nickname]), [[1, 'bb'], [2, 'cc'], [3, 'aa']]);
    // received_at까지 같으면 run_id 사전순
    const rows = [
      { participant_id: 'x', run_id: 'b', total_score: 1, elapsed_ms: 1, received_at: 't' },
      { participant_id: 'y', run_id: 'a', total_score: 1, elapsed_ms: 1, received_at: 't' }];
    assert.deepEqual(Core.buildStandings(rows).map(e => e.run_id), ['a', 'b']);
  });

  await check('personal best: lower keeps, higher or faster tie replaces (SYS-007 #3)', async () => {
    const a = setup(), p = await a.join('용사');
    await a.play(p, clear(90000, 256));
    await a.play(p, clear(120000, 100));
    let r = await a.ranking(p);
    assert.equal(r.body.entries.length, 1); assert.equal(r.body.me.total_score, 6700);
    await a.play(p, clear(60000, 300));
    r = await a.ranking(p); assert.equal(r.body.me.total_score, Core.computeScore(clear(60000, 300)).total_score);
    const best = r.body.me;
    await a.play(p, clear(60010, 300)); // 같은 점수, 더 느림 → 유지
    r = await a.ranking(p); assert.deepEqual(r.body.me, best);
  });

  await check('death [3,0,0] = 300, hidden from public, shown to admin (SYS-007 #4)', async () => {
    const a = setup(), p = await a.join('검사02');
    const { r } = await a.play(p, { outcome: 'death', elapsed_ms: 40000, hp_remaining: 0, kill_normal: 3, kill_elite: 0, kill_boss: 0 });
    assert.equal(r.status, 201); assert.equal(r.body.score, 300);
    const pub = await a.ranking(p);
    assert.equal(pub.body.entries.length, 0); assert.equal(pub.body.me, null);
    const adm = await a.call('GET', '/admin/runs', { token: 'admin-secret' });
    assert.equal(adm.status, 200); assert.equal(adm.body.records.length, 1);
    assert.equal(adm.body.records[0].outcome, 'death'); assert.equal(adm.body.records[0].nickname, '검사02'); assert.equal(adm.body.records[0].theme_id, 'royal');
  });

  await check('422 range / 403 other owner / 409 changed resend, nothing changes (SYS-007 #5)', async () => {
    const a = setup(), p = await a.join('aa'), q = await a.join('bb');
    const id = await a.run(p); a.clock.advance(100000);
    let r = await a.submit(p, id, { ...clear(90000, 256), hp_remaining: 321 });
    assert.equal(r.status, 422); assert.equal(r.body.error.code, 'INVALID_RESULT');
    r = await a.submit(q, id, clear(90000, 256)); assert.equal(r.status, 403);
    r = await a.submit(p, id, clear(90000, 256)); assert.equal(r.status, 201);
    r = await a.submit(p, id, clear(90000, 255)); assert.equal(r.status, 409); assert.equal(r.body.error.code, 'RESULT_CONFLICT');
    assert.equal(a.store._dump().results.length, 1);
    assert.equal((await a.ranking(p)).body.me.total_score, 6700);
    r = await a.submit(p, 'missing', clear(90000, 256)); assert.equal(r.status, 404);
    r = await a.call('POST', '/runs/' + id + '/result', { body: clear(90000, 256) }); assert.equal(r.status, 401);
    r = await a.call('POST', '/runs/' + id + '/result', { token: 'forged', body: clear(90000, 256) }); assert.equal(r.status, 401);
  });

  await check('different themes share one ranking with one entry per participant (SYS-007 #6)', async () => {
    const a = setup(), p = await a.join('aa'), q = await a.join('bb');
    await a.play(p, clear(100000, 200), 'frost');
    await a.play(p, clear(95000, 200), 'astral');
    await a.play(q, clear(99000, 200), 'ember');
    const r = await a.ranking();
    assert.deepEqual(r.body.entries.map(e => e.nickname), ['aa', 'bb']);
    assert.deepEqual(Object.keys(r.body.entries[0]).sort(), ['elapsed_ms', 'nickname', 'rank', 'total_score']);
  });

  await check('top 100 public with my rank returned separately (SYS-007 #7)', async () => {
    const a = setup(); let last;
    for (let i = 0; i < 101; i++) { last = await a.join('p' + i); await a.play(last, clear(30000 + i * 1000, 200)); }
    const r = await a.ranking(last);
    assert.equal(r.body.entries.length, 100); assert.equal(r.body.me.rank, 101); assert.equal(r.body.me.nickname, 'p100');
    assert.equal((await a.call('GET', '/ranking', { query: { limit: '3' } })).body.entries.length, 3);
    assert.equal((await a.call('GET', '/ranking', { query: { limit: '101' } })).status, 400);
    assert.equal((await a.call('GET', '/ranking', { token: 'forged' })).body.me, null);
  });

  await check('run creation: auth, theme whitelist, idempotent client_run_key', async () => {
    const a = setup(), p = await a.join('aa');
    const body = { theme_id: 'royal', client_run_key: 'bbbbbbbb-0000-4000-8000-000000000001' };
    assert.equal((await a.call('POST', '/runs', { body })).status, 401);
    const first = await a.call('POST', '/runs', { token: p.token, body });
    assert.equal(first.status, 201);
    const again = await a.call('POST', '/runs', { token: p.token, body });
    assert.equal(again.status, 200); assert.equal(again.body.run_id, first.body.run_id);
    assert.equal((await a.call('POST', '/runs', { token: p.token, body: { ...body, theme_id: 'nope' } })).status, 400);
    assert.equal((await a.call('POST', '/runs', { token: p.token, body: { ...body, client_run_key: 'x' } })).status, 400);
    assert.equal(Date.parse(first.body.expires_at) - Date.parse('2026-12-01T00:00:00.000Z'), Core.RUN_TTL_MS);
  });

  await check('registration: nickname/consent validation, token not public', async () => {
    const a = setup();
    assert.equal((await a.call('POST', '/participants', { body: { nickname: 'a', consent_version: Core.CONSENT_VERSION } })).status, 422);
    assert.equal((await a.call('POST', '/participants', { body: { nickname: 'abc' } })).status, 400);
    const p = await a.join('  dup  '), q = await a.join('dup');
    assert.equal(p.nickname, 'dup'); assert.ok(p.participant_id !== q.participant_id); assert.ok(p.token !== q.token);
    assert.ok(!a.store._dump().participants.some(x => x.token === p.token || x.token_hash === p.token));
  });

  await check('24h expiry → 410, server clock shorter than game time → 422', async () => {
    const a = setup(), p = await a.join('aa');
    let id = await a.run(p); a.clock.advance(Core.RUN_TTL_MS + 1);
    let r = await a.submit(p, id, clear(90000, 256)); assert.equal(r.status, 410); assert.equal(r.body.error.code, 'RUN_EXPIRED');
    r = await a.submit(p, id, clear(90000, 256)); assert.equal(r.status, 410);
    id = await a.run(p); a.clock.advance(87999);
    r = await a.submit(p, id, clear(90000, 256)); assert.equal(r.status, 422); assert.equal(r.body.error.field, 'elapsed_ms');
    a.clock.advance(1); r = await a.submit(p, id, clear(90000, 256)); assert.equal(r.status, 201); // 정확히 2초 오차까지 허용
  });

  await check('admin: 401 / 403, filter, received_at DESC paging with cursor', async () => {
    const a = setup(), p = await a.join('aa');
    for (let i = 0; i < 5; i++) await a.play(p, i % 2 ? clear(90000, 100) : { outcome: 'death', elapsed_ms: 1000, hp_remaining: 0, kill_normal: 0, kill_elite: 0, kill_boss: 0 });
    assert.equal((await a.call('GET', '/admin/runs')).status, 401);
    assert.equal((await a.call('GET', '/admin/runs', { token: p.token })).status, 403);
    const all = await a.call('GET', '/admin/runs', { token: 'admin-secret', query: { limit: '2' } });
    assert.equal(all.body.records.length, 2); assert.ok(all.body.next_cursor);
    assert.ok(all.body.records[0].received_at > all.body.records[1].received_at);
    const next = await a.call('GET', '/admin/runs', { token: 'admin-secret', query: { limit: '2', cursor: all.body.next_cursor } });
    const rest = await a.call('GET', '/admin/runs', { token: 'admin-secret', query: { limit: '2', cursor: next.body.next_cursor } });
    assert.equal(rest.body.records.length, 1); assert.equal(rest.body.next_cursor, null);
    const ids = [...all.body.records, ...next.body.records, ...rest.body.records].map(x => x.run_id);
    assert.equal(new Set(ids).size, 5);
    const clears = await a.call('GET', '/admin/runs', { token: 'admin-secret', query: { outcome: 'clear' } });
    assert.equal(clears.body.records.length, 2); assert.ok(clears.body.records.every(x => x.outcome === 'clear'));
    assert.equal((await a.call('GET', '/admin/runs', { token: 'admin-secret', query: { outcome: 'win' } })).status, 400);
    const noAdmin = setup(null), pp = await noAdmin.join('zz');
    assert.equal((await noAdmin.call('GET', '/admin/runs', { token: pp.token })).status, 403);
  });

  await check('memory store persistence round-trip', async () => {
    let saved = null;
    const persist = { load: () => saved, save: db => { saved = JSON.parse(JSON.stringify(db)); } };
    const s1 = MemoryStore.createMemoryStore(persist);
    await s1.insertParticipant({ id: 'p', nickname: 'aa', consent_version: 'c', created_at: 't', token_hash: 'h' });
    const s2 = MemoryStore.createMemoryStore(persist);
    assert.equal((await s2.getParticipantByTokenHash('h')).nickname, 'aa');
    const broken = MemoryStore.createMemoryStore({ load: () => ({ junk: true }), save() {} });
    assert.equal(await broken.getParticipantByTokenHash('h'), null);
  });

  return passed;
}
if (typeof module === 'object' && module.exports) module.exports = runRankingSpec;
