import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { check, done, startRealHost } from "./lib.mjs";

// Canvas Labs "Copy to another workspace" (labsCarry), the half that keeps the copy: Canvas's worker in the workspace chosen, on the real
// host, with no browser. Who may do it (the person, never an app or an agent), what is refused whole, one board for one press, and a board
// as large as a copy can be. The sheet and Canvas's own part are in labs-canvas-carry.e2e.mjs, which needs Chrome.
//
//   node tools/e2e/labs-canvas-carry.api.e2e.mjs --binary target/debug/mini
//
// Needs the packed Canvas built into the binary (`pnpm build`, then `cargo build -p mini`). About five seconds.
const i = process.argv.indexOf("--binary"), binary = i > 0 ? process.argv[i + 1] : process.env.MINI_E2E_BINARY;
if (!binary) throw new Error("pass --binary target/debug/mini");
const APP = "dev.mini.canvas", ACTION = "canvas.board.receive.v1";
const host = await startRealHost(resolve(binary));
const call = async (method, path, body, token = host.shellToken) => {
  const r = await fetch(`${host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const good = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const box = (o = {}) => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 80, rot: 0, fill: "accent", stroke: "accent", ...o });
const written = (shapes) => JSON.stringify({ v: 1, top: [shapes[0][0]], shapes });
const TWO = written([["c:1", box({ text: "Hello" })], ["c:2", box({ x: 300, source: { kind: "note", id: "n_secret" } })]]);

try {
  await host.install(APP);
  const work = (await good("POST", "local/workspaces", { name: "Work" })).id;
  const receive = (input = {}, token) => call("POST", "actions/invoke", { action: ACTION, context: { workspace: work }, input: { board: "canvas.copy.one", title: "Roadmap", shapes: TWO, ...input } }, token);
  const { token } = await good("POST", `apps/${APP}/token`, { instance: "v_work", context: { workspace: work } });
  const kept = async (key, workspace = work) => (await good("POST", "cap/storage.kv/get", { key, expectedWorkspace: workspace }, token)).value;
  const LIST = `mini.canvas.boards.v1:${encodeURIComponent(work)}`, waiting = (b) => `mini.canvas.waiting.v1:${b}`;

  await check("Canvas's own view is refused by its worker: only the person copies", async () => {
    const r = await receive({}, token);
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.match(JSON.stringify(r.body), /Only you can copy a board here/);
    assert.equal(await kept(LIST), null);
  });
  await check("a connected agent is refused", async () => {
    const out = await new Promise((ok) => execFile(binary, ["call", ACTION, JSON.stringify({ board: "canvas.copy.one", title: "Roadmap", shapes: TWO }), "--as-agent", "claude", "--profile", join(dirname(host.workspace), "profile")], { timeout: 8000 }, (e, so, se) => ok({ failed: !!e, text: `${so}${se}` })));
    assert.ok(out.failed || /pending|denied|forbidden/i.test(out.text), out.text.slice(0, 400));
    assert.equal(await kept(LIST), null, out.text.slice(0, 400));
  });
  await check("one bad shape refuses the whole, and so does what is not a board", async () => {
    for (const input of [{ shapes: written([["c:1", box()], ["c:2", box({ w: -4 })]]) }, { shapes: "{}" }, { board: "canvas" }, { board: "canvas.session.abc" }, { title: " " }]) {
      const r = await receive(input);
      assert.equal(r.status, 400, `${JSON.stringify(input).slice(0, 80)}: ${JSON.stringify(r.body)}`);
    }
    assert.equal(await kept(LIST), null);
  });
  await check("the person's copy is on the list there with its shapes waiting, cleaned, and nowhere else", async () => {
    const r = await receive();
    assert.deepEqual([r.status, r.body.output], [200, { title: "Roadmap" }]);
    assert.deepEqual((await kept(LIST)).boards.map((b) => [b.id, b.title]), [["canvas.copy.one", "Roadmap"]]);
    const shapes = await kept(waiting("canvas.copy.one"));
    assert.deepEqual(shapes.shapes.map(([id, s]) => [id, s.text ?? null]), [["c:1", "Hello"], ["c:2", null]]);
    assert.ok(!JSON.stringify(shapes).includes("n_secret"));
    const here = (await good("POST", `apps/${APP}/token`, { instance: "v_here", context: { workspace: host.workspaceId } })).token;
    assert.deepEqual((await good("POST", "cap/storage.kv/list", { prefix: "" }, here)).keys, []);
  });
  await check("the same press again makes no second board; a new one gets a free name", async () => {
    await receive();
    assert.deepEqual((await receive({ board: "canvas.copy.two" })).body.output, { title: "Roadmap 2" });
    assert.deepEqual((await kept(LIST)).boards.map((b) => b.title), ["Roadmap", "Roadmap 2"]);
  });
  await check("a board as large as a copy can be is taken; a larger one is refused", async () => {
    const many = (n, words) => written(Array.from({ length: 1999 }, (_, k) => [`c:${k + 1}`, box({ x: k, text: words.repeat(n) })]));
    const large = many(280, "a");
    assert.ok(large.length > 800_000 && large.length <= 900_000, String(large.length));
    const at = Date.now(), r = await receive({ board: "canvas.copy.large", title: "Large", shapes: large });
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
    assert.equal((await kept(waiting("canvas.copy.large"))).shapes.length, 1999);
    console.log(`       1999 shapes, ${Math.round(large.length / 1000)} KB, in ${Date.now() - at} ms`);
    for (const shapes of [many(340, "a"), many(140, "அ")]) assert.equal((await receive({ board: "canvas.copy.larger", shapes })).status, 400);
    assert.equal((await kept(LIST)).boards.length, 3);
  });
  await check("the hundredth board is the last", async () => {
    const list = await kept(LIST);
    await good("POST", "cap/storage.kv/set", { key: LIST, value: { ...list, boards: Array.from({ length: 100 }, (_, k) => ({ id: `canvas.copy.b${k}`, title: `B${k}`, at: 1 })) } }, token);
    const r = await receive({ board: "canvas.copy.late" });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(JSON.stringify(r.body), /100 boards/);
    assert.equal(await kept(waiting("canvas.copy.late")), null);
  });
} finally { await host.close(); }
done([]);
