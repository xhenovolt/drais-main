/**
 * PURE: split a SQL script into single statements and point out the dangerous ones.
 * Knows quotes, backticks and comments, so a ";" inside text never cuts a statement in half.
 * Used by the Migrations page (preview) and by the server (the run itself), so both see the same thing.
 */
export interface Statement { sql: string; /** why this one can lose data, or null */ risk: string | null }
export type SplitResult = { ok: true; statements: Statement[] } | { ok: false; error: string };

/** The statement without comments or quoted text, one space between words: for recognising it, never for running it. */
function bones(sql: string): string {
  // One pass from left to right: an apostrophe inside a comment is not text, and "--" inside text is not a comment.
  // Code hidden in /*! … */ (or TiDB's /*T! … */) does run, so only its markers are removed.
  return sql.replace(
    /'(?:[^'\\]|\\[\s\S]|'')*'|"(?:[^"\\]|\\[\s\S]|"")*"|(`(?:[^`]|``)*`)|\/\*[TM]?!(?:\d+|\[[^\]]*\])?|\/\*[\s\S]*?\*\/|\*\/|--(?=\s|$)[^\n]*|#[^\n]*/g,
    (m, name) => (name ? ' x ' : m[0] === "'" || m[0] === '"' ? "''" : ' '),
  ).replace(/\s+/g, ' ').trim();
}

export function riskOf(sql: string): string | null {
  const s = bones(sql).toUpperCase();
  if (/^DROP (DATABASE|SCHEMA)\b/.test(s)) return 'Deletes a whole database';
  if (/^DROP (TEMPORARY )?TABLE\b/.test(s)) return 'Deletes a table and all its data';
  if (/^TRUNCATE\b/.test(s)) return 'Empties a table';
  if (/^ALTER TABLE\b/.test(s) && /\bDROP (?!INDEX\b|KEY\b|FOREIGN\b|PRIMARY\b|CONSTRAINT\b|CHECK\b|DEFAULT\b)/.test(s)) return 'Deletes a column and its data';
  if (/^ALTER TABLE\b/.test(s) && /\b(MODIFY|CHANGE)\b/.test(s)) return 'Changes a column; values may be cut or lost';
  if (/^(WITH\b.*\b)?DELETE\b/.test(s)) return /\bWHERE\b/.test(s) ? 'Deletes rows' : 'Deletes EVERY row in the table';
  if (/^(WITH\b.*\b)?UPDATE\b/.test(s)) return /\bWHERE\b/.test(s) ? 'Changes existing rows' : 'Changes EVERY row in the table';
  if (/^REPLACE\b/.test(s)) return 'Overwrites existing rows';
  if (/^(GRANT|REVOKE|(CREATE|ALTER|DROP) USER|SET GLOBAL|SET PASSWORD)\b/.test(s)) return 'Changes database accounts or server settings';
  return null;
}

export function splitSql(script: string): SplitResult {
  const out: Statement[] = [];
  let start = 0, i = 0;
  const n = script.length;
  const push = (end: number) => {
    const sql = script.slice(start, end).trim();
    if (bones(sql)) out.push({ sql, risk: riskOf(sql) });
  };
  while (i < n) {
    const c = script[i], next = script[i + 1];
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      for (; j < n; j++) {
        if (script[j] === '\\' && c !== '`') { j++; continue; }
        if (script[j] === c) { if (script[j + 1] === c) { j++; continue; } break; }
      }
      if (j >= n) return { ok: false, error: `A ${c} is opened but never closed, near: ${script.slice(i, i + 40)}` };
      i = j + 1;
    } else if (c === '#' || (c === '-' && next === '-' && (i + 2 >= n || /\s/.test(script[i + 2])))) {
      const j = script.indexOf('\n', i); i = j < 0 ? n : j + 1;
    } else if (c === '/' && next === '*') {
      const j = script.indexOf('*/', i + 2);
      if (j < 0) return { ok: false, error: 'A /* comment is opened but never closed' };
      i = j + 2;
    } else if (c === ';') {
      push(i); start = ++i;
    } else i++;
  }
  push(n);
  for (const { sql } of out) {
    const s = bones(sql).toUpperCase();
    if (/^DELIMITER\b/.test(s)) return { ok: false, error: 'DELIMITER belongs to the mysql program and does not work here. Procedures and triggers cannot be run from this page.' };
    if (/^USE\b/.test(s)) return { ok: false, error: 'USE is not allowed: migrations always run on the DRAIS database.' };
  }
  return { ok: true, statements: out };
}
