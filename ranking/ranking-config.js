'use strict';
// 랭킹 연결 설정.
// apiBase가 빈 문자열이면 이 브라우저 안의 "로컬 모의 서버"를 사용한다(다른 사람과 공유되지 않음).
// Cloudflare Worker를 배포한 뒤 주소를 넣으면 실제 서버를 사용한다. 예: 'https://dungeon-ranking.<계정>.workers.dev'
// 비밀키·관리자 토큰은 이 파일에 넣지 않는다(공개 저장소에 올라감).
var RANKING_CONFIG = {
  apiBase: 'https://dungeon-ranking.three-min-dungeon.workers.dev',
  // 모의 모드 전용 관리자 토큰. 실제 서버의 관리자 토큰은 Worker secret(ADMIN_TOKEN)으로만 관리한다.
  mockAdminToken: 'local-admin'
};
