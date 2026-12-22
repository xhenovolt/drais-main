import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { riskOf, splitSql } from '../sql-split.ts';
import { controlCan, permissionsFor, sanitizePermissions } from '../permissions.ts';

const parts = (s) => { const r = splitSql(s); assert.ok(r.ok, r.error); return r.statements.map((x) => x.sql); };
describe('splitting SQL', () => {
  it('cuts at every ;, also on one line', () => assert.deepEqual(parts('SELECT 1; SELECT 2;\nSELECT 3'), ['SELECT 1', 'SELECT 2', 'SELECT 3']));
  it('leaves ; inside text, names and comments alone', () => {
    assert.equal(parts("INSERT INTO t VALUES ('a;b', \"c;d\", 'it''s; ok', 'x\\';y')").length, 1);
    assert.equal(parts('SELECT `a;b` /* no; */ -- no;\n FROM t # no;\n').length, 1);
  });
  it('ignores comments alone', () => assert.deepEqual(parts('-- hello;\n/* x */;\n'), []));
  it('is not fooled by an apostrophe in a comment', () => {
    const r = splitSql("-- the device's clock\nDROP TABLE x;\n# don't\nALTER TABLE y ADD a INT COMMENT 'b; -- c'; /* it's */ SELECT 1");
    assert.deepEqual(r.statements.map((x) => !!x.risk), [true, false, false]);
    assert.ok(riskOf("DELETE FROM `it's` -- it's")); assert.ok(riskOf('/*T![x] DROP TABLE y */'));
  });
  it('refuses unfinished text, DELIMITER and USE', () => {
    for (const s of ["SELECT 'abc", 'SELECT 1 /* x', 'DELIMITER //\nSELECT 1', 'USE mysql; SELECT 1']) assert.equal(splitSql(s).ok, false, s);
  });
  it('reads every migration file in the codebase', () => {
    const root = new URL('../../../../', import.meta.url);
    for (const d of ['database/migrations/tidb/', 'migrations/']) for (const f of readdirSync(new URL(d, root)).filter((x) => x.endsWith('.sql'))) {
      const r = splitSql(readFileSync(new URL(d + f, root), 'utf8'));
      assert.ok(r.ok && r.statements.length, `${f}: ${r.error ?? 'nothing found'}`);
    }
  });
});
describe('warnings', () => {
  it('flags what can lose data', () => {
    for (const s of ['drop table x', '/* hi */ DROP TABLE x', '/*!40000 DROP TABLE x */', 'TRUNCATE x', 'DELETE FROM x', 'UPDATE x SET a=1', 'ALTER TABLE x DROP COLUMN a', 'ALTER TABLE x DROP a', 'ALTER TABLE x MODIFY a INT', 'WITH c AS (SELECT 1) DELETE FROM x'])
      assert.ok(riskOf(s), s);
    assert.match(riskOf("DELETE FROM x -- WHERE id=1"), /EVERY/); assert.match(riskOf("UPDATE x SET a='WHERE'"), /EVERY/);
  });
  it('stays quiet for additions', () => {
    for (const s of ['CREATE TABLE x (a INT)', 'ALTER TABLE x ADD COLUMN a INT', 'ALTER TABLE x DROP INDEX i', "INSERT INTO x VALUES ('DROP TABLE y')", 'SELECT 1']) assert.equal(riskOf(s), null, s);
  });
});
describe('who may run migrations', () => {
  it('only a super admin', () => {
    for (const p of ['migrations.view', 'migrations.run']) {
      assert.ok(controlCan('XHENVOLT_SUPER_ADMIN', p));
      for (const r of ['XHENVOLT_OPERATOR', 'XHENVOLT_VIEWER', null]) assert.equal(controlCan(r, p), false);
      assert.deepEqual(sanitizePermissions([p]), []);
      assert.ok(!permissionsFor({ role: 'XHENVOLT_OPERATOR', permissions: [p] }).includes(p));
    }
  });
});
