# 랭킹 서버 (Cloudflare Workers + D1)

게임은 GitHub Pages(정적)에 있고, 랭킹 API만 이 Worker가 담당합니다. 규칙·점수·정렬·오류 처리 코드는 `../ranking/`의 공통 파일을 그대로 가져와 씁니다. 그래서 게임의 로컬 모의 서버와 실제 서버가 같은 로직으로 동작합니다.

- API: `POST /participants`, `POST /runs`, `POST /runs/{id}/result`, `GET /ranking`, `GET /admin/runs` (기획서 RANK-SYS-005)
- 저장: D1 (`schema.sql`, RANK-TBL-001~005)
- 관리자 인증: Worker secret `ADMIN_TOKEN`과 일치하는 Bearer 토큰. 비밀값은 저장소에 넣지 않습니다.
- 참가자 인증: 등록 때 발급한 무작위 토큰. 서버에는 SHA-256 해시만 저장하고, 게임은 브라우저 localStorage에 보관합니다.

## 처음 배포하기 (사용자가 직접 실행)

계정 생성, 로그인, 비밀값 입력은 본인이 직접 해야 합니다. 무료 요금제 범위에서 시작할 수 있지만, 요금과 한도는 Cloudflare 안내를 확인하세요.

1. [Node.js LTS](https://nodejs.org/)를 설치하고 Cloudflare 계정을 만듭니다.
2. PowerShell을 열고 이 `server` 폴더로 이동한 뒤 로그인합니다. 브라우저가 열리면 Cloudflare에 로그인하고 **Allow**를 누릅니다. 처음 실행하면 wrangler 설치를 물어보는데, `y`를 입력합니다.

```powershell
cd "<저장소 경로>\server"
npx.cmd wrangler login
npx.cmd wrangler whoami
```

   Windows PowerShell은 기본 설정에서 `npx`(npx.ps1) 실행을 막습니다. 이 문서의 명령은 그래서 모두 `npx.cmd`로 적었습니다. 아래 명령도 모두 이 `server` 폴더에서 실행합니다.

3. D1 데이터베이스를 만들고, 출력된 `database_id`를 `wrangler.toml`에 넣습니다.

```powershell
npx.cmd wrangler d1 create dungeon-ranking
```

4. 테이블을 만듭니다.

```powershell
npx.cmd wrangler d1 execute dungeon-ranking --remote --file=schema.sql
```

5. 관리자 토큰을 등록합니다. 길고 무작위한 값을 쓰세요. 입력 창에 직접 붙여넣습니다.

```powershell
npx.cmd wrangler secret put ADMIN_TOKEN
```

6. 배포합니다. 출력된 `https://dungeon-ranking.<계정>.workers.dev` 주소를 기록합니다.

```powershell
npx.cmd wrangler deploy
```

7. 게임 저장소의 `ranking/ranking-config.js`에서 `apiBase`를 위 주소로 바꾸고 커밋·푸시하면, GitHub Pages의 게임이 실제 서버를 사용합니다.
8. 관리자 화면은 `admin.html`입니다. 5번에서 정한 토큰으로 로그인합니다.

## 로컬 실행 (선택)

```powershell
npx.cmd wrangler d1 execute dungeon-ranking --local --file=schema.sql
npx.cmd wrangler dev
```

로컬 Worker를 게임에서 쓰려면 `wrangler.toml`의 `ALLOWED_ORIGINS`에 게임을 여는 로컬 주소를 추가합니다. 로컬 `ADMIN_TOKEN`은 `server/.dev.vars`에 `ADMIN_TOKEN=...` 형식으로 넣습니다. 이 파일은 커밋하지 않습니다.

## 아직 하지 않은 것

- 요청 횟수 제한(429)은 미구현입니다. 기획서 T04에 따라 제한 수치를 정한 뒤 Cloudflare Rate Limiting 등으로 추가합니다. 게임 클라이언트는 429와 `Retry-After`를 이미 처리합니다.
- 공개 랭킹은 클리어 기록 전체를 읽어 JS로 대표 기록을 고릅니다. 테스트 규모에는 충분하지만, 기록이 많아지면 SQL 집계나 캐시로 바꿔야 합니다.
- 보관 기간, 삭제, 동의 철회, 오류 로그 범위는 T05 미정입니다. 지금은 자동 삭제가 없습니다.
