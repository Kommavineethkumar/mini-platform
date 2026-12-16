// Real host and Chromium. Measure API completion separately from frame delivery in browser-frame-ui.
import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { animatedServer, now, sleep, startHost, stats } from "./browser-frame-lib.mjs";
import { sample } from "./browser-resources.mjs";

process.env.MINI_ENGINE_IDLE_MS = "2000";
const report = { idleMs: 2000, samples: [], rounds: [] };
const web = await animatedServer();
let host;
try {
  host = await startHost();
  report.build = host.build;
  const profile = join(host.tmp, "home");
  const privateRoot = join(profile, "engines", "dev.mini.engine.chromium", "private");
  const take = phase => {
    const point = { phase, ...sample(host.host.pid, profile) };
    report.samples.push(point);
    console.log(JSON.stringify(point));
    return point;
  };
  const instance = "v1";
  const token = await host.api("POST", "/api/v1/apps/dev.mini.browser/token", { instance });
  assert.ok(token.body?.token, "Browser token required");
  const call = async (op, args) => {
    const r = await host.api("POST", "/api/v1/cap/host.webview/" + op, { viewInstance: instance, ...args }, token.body.token);
    assert.equal(r.status, 200, op + " failed");
    return r;
  };
  const create = async (path, isPrivate) => {
    const r = await call("create", { url: web.url(path), private: isPrivate, bounds: { x: 0, y: 0, w: 960, h: 640 } });
    assert.match(r.body.id, /^cr_/);
    return r;
  };
  take("baseline");
  for (let round = 1; round <= 5; round++) {
    const ids = [], open = [], close = [], resize = [];
    for (let i = 0; i < 8; i++) {
      const r = await create(i % 2 ? "/a" : "/b", false);
      ids.push(r.body.id);
      open.push(r.ms);
    }
    assert.equal(new Set(ids).size, 8);
    await sleep(1500);
    take("open-" + round);
    for (const id of ids) {
      resize.push((await call("setBounds", { id, bounds: { x: 0, y: 0, w: 640, h: 480 } })).ms);
    }
    for (const id of ids) close.push((await call("close", { id })).ms);
    report.rounds.push({ round, openMs: stats(open), resizeMs: stats(resize), closeMs: stats(close) });
    await sleep(1000);
    take("closed-" + round);
  }
  const tab = await create("/idle", true);
  assert.ok(readdirSync(privateRoot).length > 0);
  take("private-open");
  await call("close", { id: tab.body.id });
  const start = now();
  while (readdirSync(privateRoot).length && now() - start < 20000) await sleep(250);
  report.privateCleanupMs = Math.round(now() - start);
  take("settled");
  assert.equal(readdirSync(privateRoot).length, 0, "private profile remained after idle shutdown");
} catch (e) {
  report.error = String(e);
  throw e;
} finally {
  web.close();
  writeFileSync(process.env.OUT ?? join(tmpdir(), "mini-browser-churn.json"), JSON.stringify(report, null, 2));
  await host?.stop();
}
