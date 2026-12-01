// 3분던전 랭킹 API (Cloudflare Workers + D1).
// 규칙·점수·정렬·오류 처리는 게임 저장소의 ranking/ 공통 코드를 그대로 사용한다(모의 서버와 동일 로직).
import RankingService from '../../ranking/ranking-service.js';
import { createD1Store } from './d1-store.js';

const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const headers = { 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600', Vary: 'Origin' };
  if (origin && (allowed.includes('*') || allowed.includes(origin))) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function json(status, body, extra) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);

    let body;
    if (request.method === 'POST') {
      const text = await request.text();
      if (text.length > 4096) return json(413, { error: { code: 'INVALID_REQUEST', message: '요청이 너무 큽니다.' } }, cors);
      try { body = text ? JSON.parse(text) : undefined; } catch { return json(400, { error: { code: 'INVALID_REQUEST', message: '요청 형식이 올바르지 않습니다.' } }, cors); }
    }

    const service = RankingService.createService({
      store: createD1Store(env.DB),
      now: () => new Date(),
      uuid: () => crypto.randomUUID(),
      randomToken: () => hex(crypto.getRandomValues(new Uint8Array(32))),
      hash: async text => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
      adminToken: env.ADMIN_TOKEN || null
    });

    try {
      const res = await service.handle({
        method: request.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        authorization: request.headers.get('Authorization'),
        body
      });
      return json(res.status, res.body, cors);
    } catch (e) {
      console.error('ranking error', e && e.stack || e);
      // 원시 서버 오류는 응답에 포함하지 않는다(RANK-UI-003).
      return json(500, { error: { code: 'SERVER_ERROR', message: '서버 오류' } }, cors);
    }
  }
};
