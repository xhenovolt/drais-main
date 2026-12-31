-- 075_jeton.sql
-- Links between Jeton people and Control Center operators, and the one-time ids of changes sent by Jeton. Run after 074.
-- Safe to run more than once. DRAIS also creates the tables itself the first time they are needed.
CREATE TABLE IF NOT EXISTS jeton_links (
  jeton_user_id   VARCHAR(64)  NOT NULL PRIMARY KEY,
  jeton_name      VARCHAR(120) NULL,
  control_user_id BIGINT       NOT NULL,
  status          VARCHAR(10)  NOT NULL DEFAULT 'pending',
  approved_by     BIGINT       NULL,
  approved_at     DATETIME     NULL,
  last_used_at    DATETIME     NULL,
  created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_jeton_links_user (control_user_id)
);
CREATE TABLE IF NOT EXISTS jeton_requests (
  jti             VARCHAR(64)  NOT NULL PRIMARY KEY,
  jeton_user_id   VARCHAR(64)  NOT NULL,
  control_user_id BIGINT       NULL,
  method          VARCHAR(8)   NOT NULL,
  path            VARCHAR(190) NOT NULL,
  ip              VARCHAR(64)  NULL,
  created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_jeton_requests_at (created_at)
);
