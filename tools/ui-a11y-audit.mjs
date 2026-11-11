#!/usr/bin/env node
// Heuristic static audit; findings should be checked in context.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const findings = [];
const packages = new Set();
async function walk(dir) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(file);
    else if (/\.(tsx|css)$/.test(entry.name)) await audit(file);
  }
}
function add(file, source, index, rule, message) {
  const relative = path.relative(root, file).split(path.sep).join('/');
  const parts = relative.split('/');
  const src = parts.indexOf('src');
  findings.push({ package: parts.slice(0, src).join('/'), file: relative, line: source.slice(0, index).split('\n').length, rule, message });
}
async function audit(file) {
  const relative = path.relative(root, file).split(path.sep).join('/');
  packages.add(relative.split('/').slice(0, relative.split('/').indexOf('src')).join('/'));
  const source = await readFile(file, 'utf8');
  if (file.endsWith('.tsx')) {
    // JSX expressions may include >, so match balanced braces and quotes in the opening tag.
    const tags = /<(button|IconButton|div|span)\b/g;
    for (const match of source.matchAll(tags)) {
      let i = match.index + match[0].length, braces = 0, quote = '';
      for (; i < source.length; i++) {
        const c = source[i];
        if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
        if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
        if (c === '{') braces++; else if (c === '}') braces--; else if (c === '>' && braces === 0) break;
      }
      const tag = source.slice(match.index, i + 1);
      if (match[1] === 'button' || match[1] === 'IconButton') {
        const named = /\b(?:aria-label|aria-labelledby|label|title)\s*=/.test(tag);
        const end = source.indexOf(`</${match[1]}>`, i + 1);
        const content = !/\/\s*>$/.test(tag) && end !== -1 ? source.slice(i + 1, end) : '';
        const text = content.replace(/<[^>]*>/g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').trim();
        if (!named && !text) add(file, source, match.index, 'button-label', 'Button has no apparent accessible name');
      } else if (/\bonClick\s*=/.test(tag) && !/\b(?:role|tabIndex)\s*=/.test(tag) && !/\baria-hidden\s*=\s*(?:"true"|'true'|\{\s*true\s*\})/.test(tag)) {
        // aria-hidden="true" marks a pointer-only surface (a scrim, a decorative tick) whose keyboard path lives elsewhere.
        add(file, source, match.index, 'clickable-semantics', 'Clickable element has no role or tabIndex');
      }
    }
  } else {
    const cleaned = source.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
    for (const match of cleaned.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const body = match[2];
      const outline = /\boutline\s*:\s*(?:none|0)(?=\s*[;!}]|\s*$)/i.exec(body);
      if (outline && !/\b(?:box-shadow|border(?:-\w+)?|outline-(?:color|style|width))\s*:\s*(?!none\b|0(?:\s|;|$))/i.test(body)) {
        add(file, source, match.index + match[1].length + 1 + outline.index, 'focus-indicator', 'Outline removed without a replacement in the rule');
      }
      if (path.relative(root, file).startsWith(`apps${path.sep}`)) {
        for (const declaration of body.matchAll(/(?:^|;)([^:;]+):([^;]*)/g)) {
          if (declaration[1].trim().startsWith('--')) continue;
          for (const color of declaration[2].matchAll(/#[\da-fA-F]{3,4}\b|#[\da-fA-F]{6}\b|#[\da-fA-F]{8}\b/g)) {
            const at = match.index + match[1].length + 1 + declaration.index + declaration[0].indexOf(declaration[2]) + color.index;
            add(file, source, at, 'hardcoded-color', 'Hard-coded color outside a token declaration');
          }
        }
      }
    }
  }
}
for (const base of ['ui', 'apps']) {
  let packages = [];
  try { packages = await readdir(path.join(root, base), { withFileTypes: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (const pkg of packages) {
    if (!pkg.isDirectory()) continue;
    if (base === 'apps') await walk(path.join(root, base, pkg.name, 'src'));
    else {
      // UI packages can be nested; only inspect files under a src directory.
      async function findSources(dir) {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
          const next = path.join(dir, entry.name);
          if (entry.name === 'src') await walk(next); else await findSources(next);
        }
      }
      await findSources(path.join(root, base, pkg.name));
    }
  }
}
findings.sort((a,b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule));
if (process.argv.includes('--json')) console.log(JSON.stringify({ findings }, null, 2));
else {
  const summary = new Map([...packages].sort().map(pkg => [pkg, {}]));
  for (const f of findings) { const counts = summary.get(f.package) ?? {}; counts[f.rule] = (counts[f.rule] ?? 0) + 1; summary.set(f.package, counts); }
  console.log('Package | Buttons | Clickable | Focus | Colors | Total');
  console.log('--- | ---: | ---: | ---: | ---: | ---:');
  for (const [pkg, c] of summary) console.log(`${pkg} | ${c['button-label'] ?? 0} | ${c['clickable-semantics'] ?? 0} | ${c['focus-indicator'] ?? 0} | ${c['hardcoded-color'] ?? 0} | ${Object.values(c).reduce((a,b) => a+b, 0)}`);
  console.log(`\n${findings.length} findings. Use --json for details.`);
}
if (process.argv.includes('--strict') && findings.length) process.exitCode = 1;
