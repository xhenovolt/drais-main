-- Pages and actions a school's super admin allowed or blocked for one role (Roles -> Pages and actions).
-- Optional to run by hand: the app creates it on first use (src/lib/rbac/role-access-server.ts).
CREATE TABLE IF NOT EXISTS role_route_rules (
  role_id BIGINT NOT NULL,
  action VARCHAR(255) NOT NULL,
  effect VARCHAR(5) NOT NULL,
  set_by BIGINT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (role_id, action)
);
