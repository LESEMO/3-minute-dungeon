-- 3분던전 랭킹 D1 스키마 (RANK-TBL-001~005). 적용: npx.cmd wrangler d1 execute dungeon-ranking --remote --file=schema.sql
-- 시각은 모두 UTC ISO 8601 문자열(ms 포함, 'Z' 끝)로 저장한다. 문자열 정렬 = 시간 정렬.

CREATE TABLE IF NOT EXISTS participants (
  id              TEXT PRIMARY KEY,                 -- UUID, 공개 API 제외
  nickname        TEXT NOT NULL CHECK (length(nickname) BETWEEN 2 AND 12),
  consent_version TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  token_hash      TEXT NOT NULL UNIQUE              -- 참가자 토큰의 SHA-256. 원문 토큰은 저장하지 않음
);

CREATE TABLE IF NOT EXISTS runs (
  id                    TEXT PRIMARY KEY,
  participant_id        TEXT NOT NULL REFERENCES participants(id),
  client_run_key        TEXT NOT NULL,
  theme_id              TEXT NOT NULL CHECK (theme_id IN ('royal','forest','frost','ember','dunes','abyss','astral')),
  started_at            TEXT NOT NULL,
  expires_at            TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','expired')),
  accepted_payload_hash TEXT,
  UNIQUE (participant_id, client_run_key)
);
CREATE INDEX IF NOT EXISTS idx_runs_participant ON runs(participant_id);

CREATE TABLE IF NOT EXISTS run_results (
  run_id        TEXT PRIMARY KEY REFERENCES runs(id),  -- 한 판당 한 행, 저장 후 불변
  outcome       TEXT NOT NULL CHECK (outcome IN ('clear','death','timeout')),
  elapsed_ms    INTEGER NOT NULL CHECK (elapsed_ms BETWEEN 0 AND 180040),
  hp_remaining  INTEGER NOT NULL CHECK (hp_remaining BETWEEN 0 AND 320),
  kill_normal   INTEGER NOT NULL CHECK (kill_normal BETWEEN 0 AND 3),
  kill_elite    INTEGER NOT NULL CHECK (kill_elite BETWEEN 0 AND 2),
  kill_boss     INTEGER NOT NULL CHECK (kill_boss BETWEEN 0 AND 1),
  time_score    INTEGER NOT NULL CHECK (time_score BETWEEN 0 AND 5000),
  hp_score      INTEGER NOT NULL CHECK (hp_score BETWEEN 0 AND 4000),
  monster_score INTEGER NOT NULL CHECK (monster_score BETWEEN 0 AND 1000),
  total_score   INTEGER NOT NULL,
  received_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_results_received ON run_results(received_at, run_id);
CREATE INDEX IF NOT EXISTS idx_results_outcome ON run_results(outcome);
