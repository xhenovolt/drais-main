-- 073_looks.sql
-- Each school's own theme (Settings, School Theme). Run after 072. Safe to run more than once.
-- DRAIS also creates the table itself the first time a school's theme is read.
-- Changes nothing for any school: a school without a row here keeps its present look.
-- `look` is a full copy, so nothing done for another school or in the Control Center can alter it.
CREATE TABLE IF NOT EXISTS school_looks (
  school_id     BIGINT      NOT NULL PRIMARY KEY,
  look_code     VARCHAR(40) NOT NULL,
  look          JSON        NOT NULL,
  personal_mode TINYINT(1)  NOT NULL DEFAULT 1,
  tab_icon      TINYINT(1)  NOT NULL DEFAULT 0,
  updated_by    BIGINT      NULL,
  updated_at    TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
