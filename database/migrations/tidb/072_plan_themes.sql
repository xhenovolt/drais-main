-- 072_plan_themes.sql
-- Which ready-made themes schools on a plan may choose. Empty (NULL) = every theme and their own colours.
-- Run after 071. Safe to run more than once. DRAIS also adds this itself when the plans page is opened.
ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS allowed_themes JSON;
