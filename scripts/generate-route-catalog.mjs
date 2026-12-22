#!/usr/bin/env node
/**
 * Lists every school-facing page and API into src/lib/modules/route-catalog.json, shown in Control Center → Plans → Routes.
 * Runs before every build, so the list cannot fall behind the code. A test checks the committed copy too.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function buildCatalog(root) {
  const app = path.join(root, 'src/app'), out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!e.name.startsWith('_')) walk(p); continue; }
      const kind = /^page\.(tsx|jsx|ts|js)$/.test(e.name) ? 'page' : /^route\.(ts|js)$/.test(e.name) ? 'api' : null;
      if (!kind) continue;
      const route = '/' + path.relative(app, dir).split(path.sep).filter((s) => s && !/^\(.*\)$/.test(s)).join('/');
      // Other sign-in domains (Control Center, parents, machines) are not part of a school's subscription.
      if (/^\/(api\/)?(control|control-center|portal|parent|platform|internal|cron|webhooks|zk-handler|verify)(\/|$)/.test(route)) continue;
      const src = kind === 'api' ? fs.readFileSync(p, 'utf8') : '';
      const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter((m) => new RegExp(`export\\s+(async\\s+function|function|const)\\s+${m}\\b|export\\s*\\{[^}]*\\b${m}\\b`).test(src));
      out.push(kind === 'api' ? { path: route, methods } : { path: route });
    }
  };
  walk(app);
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

export const render = (list) => `[\n${list.map((r) => '  ' + JSON.stringify(r)).join(',\n')}\n]\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const list = buildCatalog(process.cwd());
  fs.writeFileSync('src/lib/modules/route-catalog.json', render(list));
  console.log(`[routes] ${list.length} school routes listed`);
}
