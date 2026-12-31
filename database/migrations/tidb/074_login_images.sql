-- 074_login_images.sql
-- Pictures and logos used by the login page design (Control Center, Login Pages). Run after 073.
-- Safe to run more than once. DRAIS also creates the table itself when the first picture is added.
CREATE TABLE IF NOT EXISTS login_images (
  id         CHAR(40)    NOT NULL PRIMARY KEY,
  mime       VARCHAR(20) NOT NULL,
  data       MEDIUMBLOB  NOT NULL,
  created_by BIGINT      NULL,
  created_at TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP
);
