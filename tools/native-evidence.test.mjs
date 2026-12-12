// Protocol and report validation only. These tests never start a native Mini window.
import test from "node:test";
import assert from "node:assert/strict";
import { fixture, matrix, verify } from "./native-evidence.mjs";

const revision = "a".repeat(40);
const engines = { linux: "WebKitGTK", darwin: "WKWebView", win32: "WebView2" };
const example = (os = "linux") => ({
  schema: "mini.native-interactions/1", mode: "operator-observed", revision,
  os, osVersion: "fixture", engine: engines[os], engineVersion: "fixture", ime: "fixture", address: "pane",
  recorded: "2026-01-01T00:00:00Z", binarySHA256: "c".repeat(64), confirmed: true, exitCode: 0,
  visits: [
    { id: 0, source: -1, focus: true, composition: true, resize: [700, 400], initial: [900, 400], overlay: true, audio: true },
    { id: 1, source: 0, popout: true },
  ],
});

test("the local fixture reuses the trusted click check and requires a separate visit after completion", async t => {
  const server = await fixture();
  t.after(server.close);
  const visit = async () => {
    const response = await fetch(server.url);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const html = await response.text();
    assert.match(html, /Page received one click, then k\./);
    assert.match(html, /compositionend/);
    return new URL(html.match(/data-report="([^"]+)"/)[1], server.url);
  };
  const send = (url, kind, value = true) => fetch(url, { method: "POST", body: JSON.stringify({ kind, value }) });
  const original = await visit();
  const premature = await visit();
  assert.equal((await send(original, "popout")).status, 400);
  assert.equal((await send(original, "composition", "private text")).status, 400);
  assert.equal((await send(original, "secret")).status, 400);
  const { id, source, ...events } = example().visits[0];
  for (const [k, v] of Object.entries(events)) assert.equal((await send(original, k, v)).status, 200);
  assert.equal((await send(premature, "popout")).status, 400);
  const retry = await visit();
  assert.equal((await send(retry, "popout")).status, 400);
  for (const [k, v] of Object.entries(events)) assert.equal((await send(retry, k, v)).status, 200);
  const moved = await visit();
  assert.equal((await send(moved, "popout")).status, 200);
  const report = { ...example(), visits: server.visits };
  verify(report, revision);
  await send(retry, "focus", false);
  assert.throws(() => verify(report, revision), /complete source/);
});

test("a missing or negative interaction cannot count as observed", () => {
  for (const key of ["focus", "composition", "resize", "overlay", "audio", "initial"]) {
    const report = example();
    report.visits[0][key] = false;
    assert.throws(() => verify(report, revision), /complete source/);
  }
  const report = example();
  report.visits[0].resize = [900, 450];
  assert.throws(() => verify(report, revision), /complete source/);
  report.visits[0].resize = [800, 450];
  report.visits[1].source = 1;
  assert.throws(() => verify(report, revision), /complete source/);
});

test("rejects unconfirmed, interrupted, mismatched and headless reports", () => {
  for (const change of [
    { confirmed: false }, { exitCode: null }, { exitCode: 1 }, { binarySHA256: "" }, { mode: "headless" },
    { engine: "Chromium" }, { revision: "f".repeat(40) }, { ime: "" }, { engineVersion: "" }, { visits: [] },
  ]) assert.throws(() => verify({ ...example(), ...change }, revision));
});

test("the matrix requires three distinct operating systems at the same revision", () => {
  assert.throws(() => matrix([], revision), /linux/);
  assert.throws(() => matrix([example(), example(), example("darwin")], revision), /win32/);
  assert.throws(() => matrix([example(), { ...example("darwin"), address: "topbar" }], revision), /address field/);
  matrix(Object.keys(engines).map(example), revision);
});
