#!/usr/bin/env node
/**
 * What each school page and API asks of a role, into src/lib/rbac/role-catalog.json. Read by Roles → Pages and actions
 * and by the role check itself (src/lib/rbac/role-access-server.ts). Runs before every build, after the route list.
 *
 *   pages: { "/staff": { roles?: ["admin"], uses?: ["GET /api/staff/list"] } }
 *   apis:  { "POST /api/x": ["code", "@role"] }  any one opens it; [] = the handler decides in code; absent = no role check at all
 *   only:  { "POST /api/x": ["admin"] }  no check of its own, but called only from pages the menu shows to these roles
 *   elsewhere: actions also called from parts shared by every page, so no single page decides about them
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { fileURLToPath } from 'node:url';
import { buildCatalog } from './generate-route-catalog.mjs';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const CODE = /^[a-z_]+(\.[a-z_*]+)+$/;
const CHECK = /^(checkPermission|checkAnyPermission|requirePermission|requireAnyPermission|userCan|userCanMany|userHasRole|canAny|authorize|requireAuthorize|checkAuthorize|authorizeMany)$/;
const parse = (file, src) => ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const each = (node, fn) => { fn(node); node.forEachChild((c) => each(c, fn)); };
const segs = (p) => p.split(/[?#]/)[0].split('/').filter(Boolean);

export function buildRoleCatalog(root) {
  const app = path.join(root, 'src/app');
  const routes = buildCatalog(root);
  const files = new Map(); // absolute path → parsed file
  const load = (f) => { if (!files.has(f)) files.set(f, parse(f, fs.readFileSync(f, 'utf8'))); return files.get(f); };
  const resolve = (from, spec) => {
    const base = spec.startsWith('@/') ? path.join(root, 'src', spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null;
    if (!base) return null;
    return [base, base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx'].find((f) => /\.tsx?$/.test(f) && fs.existsSync(f)) ?? null;
  };
  // "(group)" folders are not part of the URL, so find each file by walking, not by joining the route.
  const fileOf = new Map();
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/^(page|route)\.tsx?$/.test(e.name)) fileOf.set('/' + path.relative(app, dir).split(path.sep).filter((s) => s && !/^\(.*\)$/.test(s)).join('/') + (e.name[0] === 'r' ? '#api' : ''), p);
    }
  })(app);

  // ── APIs: which permission codes open each action ──────────────────────────
  /** Codes named, and whether anything is checked, from `node` through the functions of the same or an imported file it calls. */
  const inspect = (file, node, seen, depth) => {
    const sf = load(file), out = { codes: new Set(), checked: false };
    const local = new Map(), imported = new Map();
    for (const s of sf.statements) {
      if (ts.isFunctionDeclaration(s) && s.name) local.set(s.name.text, s);
      if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name)) local.set(d.name.text, d);
      if (ts.isImportDeclaration(s) && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings)) {
        for (const el of s.importClause.namedBindings.elements) imported.set(el.name.text, [s.moduleSpecifier.text, (el.propertyName ?? el.name).text]);
      }
    }
    const strings = (n) => each(n, (c) => {
      if (ts.isStringLiteralLike(c) && CODE.test(c.text)) out.codes.add(c.text);
      if (ts.isIdentifier(c) && local.has(c.text) && !seen.has(file + c.text) && ts.isVariableDeclaration(local.get(c.text))) { seen.add(file + c.text); strings(local.get(c.text)); }
    });
    const follow = (f, name, args) => {
      if (seen.has(f + '#' + name)) return;
      seen.add(f + '#' + name);
      const target = f === file ? local.get(name) : [...load(f).statements].flatMap((s) => ts.isVariableStatement(s) ? [...s.declarationList.declarations] : [s]).find((s) => s.name?.text === name);
      if (!target) return;
      const r = inspect(f, target, seen, depth + 1);
      if (r.checked) { out.checked = true; r.codes.forEach((c) => out.codes.add(c)); args.forEach(strings); }
    };
    each(node, (n) => {
      if (ts.isPropertyAccessExpression(n) && n.name.text === 'isSuperAdmin' && (ts.isPrefixUnaryExpression(n.parent) || ts.isIfStatement(n.parent))) out.checked = true;
      if (!ts.isCallExpression(n)) return;
      const name = ts.isIdentifier(n.expression) ? n.expression.text : null;
      if (!name) return;
      if (CHECK.test(name)) {
        out.checked = true; n.arguments.forEach(strings);
        if (/^(canAny|userHasRole)$/.test(name) && n.arguments[2]) {
          const a = ts.isIdentifier(n.arguments[2]) && local.has(n.arguments[2].text) ? local.get(n.arguments[2].text) : n.arguments[2];
          each(a, (c) => { if (ts.isStringLiteralLike(c)) out.codes.add('@' + c.text); });
        }
        return;
      }
      if (local.has(name)) return follow(file, name, [...n.arguments]);
      if (depth < 2 && imported.has(name) && /guard|gate|require|authorize|permission|session|context|access|can[A-Z]/i.test(name) && !/^(getSessionSchoolId|requireSession|checkModule|requireModule)$/.test(name)) {
        const f = resolve(file, imported.get(name)[0]);
        if (f) follow(f, imported.get(name)[1], [...n.arguments]);
      }
      // withX({ permission: 'a.b' }, handler) and the like
      n.arguments.forEach((a) => { if (ts.isObjectLiteralExpression(a)) for (const p of a.properties) if (/^permissions?$/.test(p.name?.text ?? '')) { out.checked = true; strings(p); } });
    });
    return out;
  };
  const apis = {};
  for (const r of routes.filter((x) => x.methods)) {
    const file = fileOf.get(r.path + '#api');
    if (!file) continue;
    for (const m of r.methods) {
      const target = load(file).statements.flatMap((s) => ts.isVariableStatement(s) ? [...s.declarationList.declarations] : [s]).find((s) => s.name?.text === m);
      if (!target) continue;
      const got = inspect(file, target, new Set(), 0);
      if (got.checked) apis[`${m} ${r.path}`] = [...got.codes].sort();
    }
  }

  // ── Pages: the roles the menu shows them to, and the APIs they call ─────────
  const menu = new Map(); // href → role lists, one per place it appears; null = shown to everyone
  const navFile = path.join(root, 'src/lib/navigationConfig.tsx');
  const prop = (o, n) => o.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText() === n)?.initializer;
  const visit = (node, inherited) => {
    if (ts.isObjectLiteralExpression(node) && prop(node, 'key')) {
      const own = prop(node, 'roles'), href = prop(node, 'href');
      const mine = own && ts.isArrayLiteralExpression(own) ? own.elements.map((e) => e.text) : null;
      const roles = !mine ? inherited : !inherited ? mine : mine.filter((x) => inherited.includes(x));
      if (href && ts.isStringLiteralLike(href)) menu.set(href.text, [...(menu.get(href.text) ?? []), roles]);
      const kids = prop(node, 'children');
      if (kids) visit(kids, roles);
      return;
    }
    node.forEachChild((c) => visit(c, inherited));
  };
  visit(load(navFile), null);

  const allApis = routes.filter((r) => r.methods).map((r) => ({ ...r, segs: segs(r.path) }));
  const findApi = (url) => {
    const have = segs(url), fit = (r) => r.segs.length === have.length && r.segs.every((s, i) => s === have[i] || s[0] === '[' || have[i] === '*');
    return allApis.filter(fit).sort((a, b) => a.segs.filter((s) => s[0] === '[').length - b.segs.filter((s) => s[0] === '[').length)[0] ?? null;
  };
  const calls = new Map(); // file → Set of "METHOD /api/x" plus the files it imports
  const scan = (file) => {
    if (calls.has(file)) return calls.get(file);
    const got = { uses: new Set(), imports: [] };
    calls.set(file, got);
    each(load(file), (n) => {
      if (ts.isImportDeclaration(n) || (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword)) {
        const spec = ts.isImportDeclaration(n) ? n.moduleSpecifier : n.arguments[0];
        const f = spec && ts.isStringLiteralLike(spec) ? resolve(file, spec.text) : null;
        if (f && !/\/(lib|contexts)\/(?!.*(client|hooks))|\/layout\/|navigationConfig/.test(f.slice(root.length))) got.imports.push(f);
      }
      const url = ts.isStringLiteralLike(n) ? n.text : ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => '*' + s.literal.text).join('') : '';
      if (!url.startsWith('/api/')) return;
      const api = findApi(url.replace(/([^/])\*.*$/, '$1')) ?? findApi(url);
      if (!api) return;
      // The method is beside the URL, e.g. fetch(url, { method: 'POST' }); without one it is a GET.
      let call = n.parent; for (let i = 0; i < 3 && call && !ts.isCallExpression(call); i++) call = call.parent;
      const text = call && ts.isCallExpression(call) ? call.getText() : '';
      const named = METHODS.filter((m) => new RegExp(`method:[^,}]*['"]${m}['"]`).test(text));
      for (const m of named.length ? named : ['GET']) got.uses.add(`${api.methods.includes(m) ? m : api.methods[0]} ${api.path}`);
    });
    return got;
  };
  const pages = {}, reached = new Set(), usedBy = new Map();
  for (const r of routes.filter((x) => !x.methods)) {
    const file = fileOf.get(r.path);
    if (!file) continue;
    const seen = new Set(), uses = new Set(), queue = [file];
    while (queue.length) { const f = queue.pop(); if (seen.has(f)) continue; seen.add(f); const s = scan(f); s.uses.forEach((u) => uses.add(u)); queue.push(...s.imports); }
    seen.forEach((f) => reached.add(f));
    uses.forEach((u) => usedBy.set(u, [...(usedBy.get(u) ?? []), r.path]));
    // A page below a menu entry ("/staff/[id]") follows the closest one above it.
    const at = segs(r.path); let lists;
    for (let n = at.length; n > 0 && !lists; n--) lists = menu.get('/' + at.slice(0, n).join('/'));
    const roles = lists && !lists.includes(null) ? [...new Set(lists.flat())] : null;
    const entry = { ...(roles ? { roles: roles.filter((x) => x !== 'super_admin') } : {}), ...(uses.size ? { uses: [...uses].sort() } : {}) };
    if (Object.keys(entry).length) pages[r.path] = entry;
  }
  // Anything called from code no page reaches (the layout, contexts, shared helpers) may run on every page.
  const elsewhere = new Set();
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!/^(__tests__|control|devdocs)$/.test(e.name) && p !== path.join(app, 'api')) walk(p); }
      else if (/\.tsx?$/.test(e.name) && !reached.has(p) && !/route\.ts$|\/modules\/route-map|routeValidator/.test(p)) scan(p).uses.forEach((u) => elsewhere.add(u));
    }
  })(path.join(root, 'src'));
  const only = {};
  // Judged by path, not method: a call whose method could not be read from the page must not close an open page's API.
  const pathOf = (k) => k.slice(k.indexOf(' ') + 1), openPaths = new Set([...elsewhere].map(pathOf));
  for (const [key, by] of usedBy) if (by.some((p) => !pages[p]?.roles)) openPaths.add(pathOf(key));
  for (const [key, by] of usedBy) {
    if (apis[key] || openPaths.has(pathOf(key))) continue;
    const lists = by.map((p) => pages[p]?.roles);
    if (lists.every(Boolean)) only[key] = [...new Set(lists.flat())].sort();
  }
  return { pages, apis, only, elsewhere: [...elsewhere].filter((k) => usedBy.has(k)).sort() };
}

const lines = (o) => Object.keys(o).sort().map((k) => `    ${JSON.stringify(k)}: ${JSON.stringify(o[k])}`).join(',\n');
export const render = ({ pages, apis, only, elsewhere }) => `{\n  "pages": {\n${lines(pages)}\n  },\n  "apis": {\n${lines(apis)}\n  },\n  "only": {\n${lines(only)}\n  },\n  "elsewhere": ${JSON.stringify(elsewhere)}\n}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const c = buildRoleCatalog(process.cwd());
  fs.writeFileSync('src/lib/rbac/role-catalog.json', render(c));
  console.log(`[roles] ${Object.keys(c.pages).length} pages, ${Object.keys(c.apis).length} role-checked actions, ${Object.keys(c.only).length} limited by their pages`);
}
