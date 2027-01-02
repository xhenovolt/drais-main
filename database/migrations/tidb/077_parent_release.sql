-- 077_parent_release.sql
-- When parents see report cards: one row for each report set a school published, hid or gave a date, and one for each
-- learner the school treats differently. The school's choices themselves are in school_settings (key parent_access).
-- Run after 076. Safe to run more than once. DRAIS also creates both tables itself on first use.
-- A school without rows and without the setting keeps what it had: every finished report set is visible to its parents.
-- To undo: DROP TABLE parent_report_releases; DROP TABLE parent_learner_access;  (only these choices are lost)
CREATE TABLE IF NOT EXISTS parent_report_releases (
  snapshot_id VARCHAR(64) NOT NULL PRIMARY KEY,
  school_id BIGINT NOT NULL,
  state VARCHAR(10) NOT NULL,
  release_at BIGINT DEFAULT NULL,
  set_by BIGINT DEFAULT NULL,
  set_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_prr_school (school_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS parent_learner_access (
  school_id BIGINT NOT NULL,
  student_id BIGINT NOT NULL,
  rule VARCHAR(6) NOT NULL,
  note VARCHAR(200) DEFAULT NULL,
  set_by BIGINT DEFAULT NULL,
  set_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (school_id, student_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
