// Run with: node --test tools/build-dev-docs.test.mjs
// The link rules of the developer-docs checker, on a small throwaway set of pages (--dir).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-dev-docs.mjs');

function check(pages, extra = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-docs-'));
  const dir = path.join(tmp, 'developer');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'order.txt'), `# Start\n${Object.keys(pages).join('\n')}\n`);
  for (const [name, md] of Object.entries(pages)) fs.writeFileSync(path.join(dir, name), md);
  for (const [name, text] of Object.entries(extra)) {
    fs.mkdirSync(path.dirname(path.join(tmp, name)), { recursive: true });
    fs.writeFileSync(path.join(tmp, name), text);
  }
  try {
    const r = spawnSync(process.execPath, [tool, 'check', '--dir', dir, '--out', path.join(tmp, 'dist')], { encoding: 'utf8' });
    return { status: r.status, problems: r.stderr.split('\n').filter((l) => l.startsWith('problem: ')) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('a link to another page, with or without ./, is followed to that page', () => {
  const r = check({ 'welcome.md': '# Welcome\n\nSee [one](one.md) and [the part](./one.md#part).\n', 'one.md': '# One\n\n## Part\n\nText.\n' });
  assert.deepEqual(r.problems, []);
  assert.equal(r.status, 0);
});

test('a link to a page that is not in the site is a problem', () => {
  const r = check({ 'welcome.md': '# Welcome\n\nSee [gone](gone.md).\n' });
  assert.equal(r.status, 1);
  assert.deepEqual(r.problems, ['problem: welcome.md: link to gone.html goes nowhere']);
});

test('a page on another site that ends in .html is not taken for one of ours', () => {
  const r = check({ 'welcome.md': '# Welcome\n\nSee [RFC 9484](https://www.rfc-editor.org/rfc/rfc9484.html) and [a part](https://example.com/a.html#b).\n' });
  assert.deepEqual(r.problems, []);
  assert.equal(r.status, 0);
});

test('a Markdown file elsewhere in the repo is a file link, checked for existence, not a page', () => {
  const ok = check({ 'welcome.md': '# Welcome\n\nSee [notes](../crates/relay/NOTES.md).\n' }, { 'crates/relay/NOTES.md': '# Notes\n' });
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.status, 0);

  const missing = check({ 'welcome.md': '# Welcome\n\nSee [notes](../crates/relay/NOTES.md).\n' });
  assert.equal(missing.status, 1);
  assert.deepEqual(missing.problems, ['problem: link ../crates/relay/NOTES.md points to a file that does not exist']);
});

test('a page left out of order.txt is a problem', () => {
  const r = check({ 'welcome.md': '# Welcome\n' }, { 'developer/stray.md': '# Stray\n' });
  assert.equal(r.status, 1);
  assert.deepEqual(r.problems, ['problem: stray.md is not listed in order.txt']);
});

test('a block can hold one entry of a JSON list by its id, so lines added above it do not make it stale', () => {
  const json = JSON.stringify({ actions: [{ id: 'a.v1' }, { id: 'b.v1', title: 'B' }] });
  const page = (body) => `# One\n\n\`\`\`json file=../app/manifest.json entry=actions:b.v1\n${body}\n\`\`\`\n`;
  const right = check({ 'one.md': page('{\n  "id": "b.v1",\n  "title": "B"\n}') }, { 'app/manifest.json': json });
  assert.deepEqual(right.problems, []);
  const stale = check({ 'one.md': page('{\n  "id": "a.v1"\n}') }, { 'app/manifest.json': json });
  assert.equal(stale.status, 1);
});

test("the UI guidelines list the kit's icon names, all of them", async () => {
  const { readFileSync } = await import("node:fs");
  const text = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
  const names = [...text("../ui/kit/src/icons.ts").matchAll(/^\s*"([A-Za-z0-9-]+)": "</gm)].map((m) => m[1]);
  const listed = [...(text("../developer/ui-guidelines.md").match(/^The icon names[^\n]*?: ([^\n]*)\. A name written/m)?.[1] ?? "").matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  assert.ok(names.length > 100);
  assert.deepEqual(listed, names, "change the list in developer/ui-guidelines.md with ui/kit/src/icons.ts");
});
