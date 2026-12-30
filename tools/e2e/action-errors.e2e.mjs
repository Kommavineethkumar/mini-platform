// What an agent learns when a call to an app is wrong: every action of every app, on the real host, is called without what it
// needs, with ids and names that nothing has, and with dates in words. A wrong request must come back as one the caller can
// put right (`invalid_input`, `not_found`, `conflict`) and never as a fault of the app (`worker_error`, `internal`): a model that
// reads "the app failed" gives up or tries the same again, and one that reads what was wrong mends it.
//
//   node tools/e2e/action-errors.e2e.mjs --binary target/debug/mini          (the apps' dist folders must be built: `pnpm build`)
//   ... --out errors.json     also writes every answer, to look at the words
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startRealHost } from "./lib.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = resolve(arg("--binary") ?? process.env.MINI_E2E_BINARY ?? join(ROOT, "target/debug/mini"));

/** Not called: what reaches a model, a website, another computer or a program, and what only a window answers. */
const SKIP = /^(agent|browser|portal|voice|remote|builder|terminal|testing)\.|^platform\.(command|web|fetch|update|quit|restart)/;
const NOBODY = "nope-e2e-xyz";
/** A value of the right type that means nothing. `words`: a date or time as a person says it. */
function filler(key, schema = {}, words = false) {
  if (schema.enum) return schema.enum[0];
  const type = [schema.type].flat()[0];
  if (type === "number" || type === "integer") return schema.minimum ?? 1;
  if (type === "boolean") return false;
  if (type === "array") return [filler(key, schema.items ?? { type: "string" }, words)];
  if (type === "object") return Object.fromEntries((schema.required ?? []).map((k) => [k, filler(k, schema.properties?.[k], words)]));
  if (/date|day|from|to$|start|end|due/i.test(key)) return words ? "next tuesday" : "2026-12-28";
  return /time/i.test(key) ? (words ? "3 PM" : "15:00") : NOBODY;
}

/** The wrong calls of one action: nothing given, nonsense, an id that nothing has, a date in words. */
export function wrongCalls(action) {
  const { required = [], properties = {} } = action.input ?? {};
  const nonsense = Object.fromEntries(required.map((k) => [k, filler(k, properties[k])]));
  const id = Object.keys(properties).find((k) => /(^id$|Id$)/.test(k) && !(k in nonsense));
  const dates = Object.keys(properties).filter((k) => /date|day$|^from$|^start$|due|^time$/i.test(k) && [properties[k].type].flat().includes("string") && !properties[k].enum);
  return [
    ...(required.length ? [{ how: "nothing given", input: {} }] : []),
    { how: "nonsense", input: nonsense },
    ...(id ? [{ how: "an unknown id", input: { ...nonsense, [id]: NOBODY } }] : []),
    ...(dates.length ? [{ how: "a date in words", input: { ...nonsense, ...Object.fromEntries(dates.map((k) => [k, filler(k, properties[k], true)])) } }] : []),
  ];
}

const host = await startRealHost(binary);
let bad = [];
try {
  const post = async (path, body) => (await fetch(host.url + path, { method: "POST", headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })).json();
  const calls = [];
  for (const app of readdirSync(join(ROOT, "apps")).sort()) {
    const dist = join(ROOT, "apps", app, "dist"), file = join(dist, "manifest.json");
    if (!existsSync(file)) continue;
    const linked = await post("/api/v1/dev/link", { path: dist });
    if (linked.error) { console.log(`- ${app} was left out: ${linked.error.message}`); continue; }
    for (const a of JSON.parse(readFileSync(file, "utf8")).actions ?? []) {
      if (SKIP.test(a.id) || a.sideEffect === "external" || a.handler === "ui") continue;
      for (const c of wrongCalls(a)) calls.push({ app, action: a.id, ...c });
    }
  }
  if (calls.length < 500) throw new Error(`Only ${calls.length} calls to make: build the apps first (pnpm build).`);
  // Saving a login waits for the person, whatever it is called with. Here they say no to all that is asked, so that answer is looked at too.
  const answers = [];
  let next = 0, asking = true;
  const person = (async () => {
    while (asking) {
      const pending = await (await fetch(`${host.url}/api/v1/requests?status=pending`, { headers: { authorization: `Bearer ${host.shellToken}` } })).json();
      for (const r of Array.isArray(pending) ? pending : []) await post(`/api/v1/requests/${r.id}/decide`, { decision: "deny" });
      await new Promise((done) => setTimeout(done, 200));
    }
  })();
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < calls.length) {
      const c = calls[next++];
      const r = await post("/api/v1/actions/invoke", { action: c.action, input: c.input });
      answers.push({ ...c, code: r.error?.code ?? r.status, message: r.error?.message });
    }
  }));
  asking = false;
  await person;
  if (arg("--out")) writeFileSync(arg("--out"), JSON.stringify(answers, null, 1));
  const counts = answers.reduce((m, a) => m.set(a.code, (m.get(a.code) ?? 0) + 1), new Map());
  console.log(`${answers.length} wrong calls: ${[...counts].sort((a, b) => b[1] - a[1]).map(([code, n]) => `${code} ${n}`).join(", ")}`);
  bad = answers.filter((a) => a.code === "worker_error" || a.code === "internal");
  for (const a of bad) console.log(`✗ ${a.action} (${a.how}) answered ${a.code}: ${a.message}`);
} finally { await host.close(); }
if (bad.length) { console.log(`${bad.length} wrong calls came back as a fault of the app. Throw them with a code: Object.assign(new Error(words), { code: "invalid_input" }).`); process.exit(1); }
console.log("✓ every wrong call came back as something the caller can put right");
