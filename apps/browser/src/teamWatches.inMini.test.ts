// A page watched together with nothing replaced but the site: two people's own Mini hosts, the Browser's worker in each, Mini's own
// scheduler, permissions and requests, the page watcher's reading, a real Portal and a real Board. The site is a small server that the
// hosts reach the way they reach the web through a proxy.
import { createServer as httpServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.browser", BOARD = "dev.mini.teamboard", SITE = "http://harbour.mini-tests.org";
const OPEN = "The harbour gate is open to every boat this week", SHUT = "The harbour gate stays shut until the repairs are finished";
const site = { text: OPEN, asked: 0, cookies: 0 };
const page = (text: string) => `<!doctype html><title>Tide tables</title><h1>Harbour office</h1><p>${text}</p><p>The office answers letters on working days and by telephone in the morning, and boats that are longer than the quay have to call before they come in.</p>`;
const signIn = '<!doctype html><title>Sign in</title><h1>Sign in</h1><form action="/in" method="post"><label>Name <input name="u"></label><label>Password <input type="password" name="p"></label><button>Sign in</button></form>';

describe.skipIf(!process.env.MINI_E2E_BINARY)("a page two people watch, inside their own Minis", () => {
  let t: Awaited<ReturnType<typeof team>>;
  const had = { all: process.env.ALL_PROXY, no: process.env.NO_PROXY };
  const web = httpServer((req, res) => {
    if (req.headers.cookie) site.cookies++;
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.url === "/members") { res.end(signIn); return; }
    site.asked++;
    res.end(page(site.text));
  });
  // A proxy that knows one site: whatever else a host would ask the web for is refused, so this never leaves the computer.
  const proxy = httpServer((_req, res) => { res.statusCode = 502; res.end(); });
  proxy.on("connect", (req, near) => {
    near.on("error", () => near.destroy());
    if (!req.url?.startsWith("harbour.mini-tests.org:")) { near.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); return; }
    const far = connect((web.address() as AddressInfo).port, "127.0.0.1", () => { near.write("HTTP/1.1 200 OK\r\n\r\n"); near.pipe(far); far.pipe(near); });
    far.on("error", () => near.destroy());
  });

  beforeAll(async () => {
    for (const s of [web, proxy]) await new Promise<void>((ok) => { s.listen(0, "127.0.0.1", () => ok()); });
    process.env.ALL_PROXY = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    process.env.NO_PROXY = "127.0.0.1,localhost";
    t = await team({ people: ["Asha", "Ben"], apps: [APP, BOARD] });
    // In quiet hours the worker waits: this test must pass at night too.
    for (const p of ["Asha", "Ben"]) await t.of(p).call("PUT", `/apps/${APP}/settings`, { updatesQuiet: false });
  }, 180_000);
  afterAll(async () => {
    await t?.end();
    for (const [name, was] of [["ALL_PROXY", had.all], ["NO_PROXY", had.no]] as const) { if (was === undefined) delete process.env[name]; else process.env[name] = was; }
    web.closeAllConnections(); web.close(); proxy.closeAllConnections(); proxy.close();
  });

  async function view(name: string) {
    const mini: Mini = await t.of(name).mini(APP);
    vi.resetModules();
    vi.doMock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), mini, standalone: false, ready: () => mini.ready() }));
    const pages = await import("./teamPages"), w = await import("./teamWatches"), { TEAM_WATCH_ACTION, TEAM_WATCH_SCHEDULE, heardKey } = await import("./teamWatchRun");
    pages.startTeamPages();
    const stop = w.startTeamWatches();
    await until(`${name}'s watches`, () => (w.teamWatchesStatus.value === "ready" ? true : undefined), 20_000);
    const schedules = async () => (await mini.cap<{ schedules: { id: string; action: string; runs?: number }[] }>("schedule", "list", {})).schedules;
    return {
      ...w, mini, stop, schedules, TEAM_WATCH_ACTION, TEAM_WATCH_SCHEDULE,
      /** What Mini's own scheduler starts every five minutes, started now. */
      turn: () => mini.cap<{ started: boolean }>("schedule", "run", { id: TEAM_WATCH_SCHEDULE }),
      heard: (id: string) => mini.kv.get<number>(heardKey(mini.collab.scope().key, id)),
    };
  }

  it("looks from one computer at a time, tells both, and makes one task", async () => {
    const asha = await view("Asha"), ben = await view("Ben");
    expect(await asha.boardTakesTasks()).toBe(true);
    // The dialog's first look, through the host: a page behind a sign-in is known before anything is shared.
    expect(await asha.tryTeamWatch(`${SITE}/members`, "")).toMatchObject({ ok: false, problem: "sign_in" });
    expect(await asha.tryTeamWatch(`${SITE}/tables`, "")).toMatchObject({ ok: true, title: "Tide tables", says: expect.stringContaining(OPEN) });

    asha.askTeamWatch({ url: `${SITE}/tables`, title: "Tide tables" });
    const ask = asha.teamWatchAsk.value;
    if (!ask) throw new Error("nothing to watch");
    site.asked = 0;
    expect(await asha.saveTeamWatch(ask.offer, { title: ask.offer.title, ask: "", every: 60, board: true })).toBeNull();
    // Adding it has Asha's Mini look at once.
    const row = await until("the first look at Ben's", () => { const r = ben.teamWatches.value[0]; return r?.state?.at ? r : undefined; }, 30_000);
    expect(row).toMatchObject({ told: false, state: { n: 0, seenBy: { name: "Asha" } } });
    expect(row.state?.run?.problem).toBeUndefined();
    expect(await ben.schedules()).not.toContainEqual(expect.objectContaining({ id: ben.TEAM_WATCH_SCHEDULE }));
    expect(await ben.followTeamWatch(row.id, true)).toBeNull();
    await until("Ben's schedule", async () => (await ben.schedules()).some((s) => s.id === ben.TEAM_WATCH_SCHEDULE && s.action === ben.TEAM_WATCH_ACTION), 20_000);
    await until("Ben among those told", () => asha.teamWatches.value[0]?.others.some((p) => p.name === "Ben"), 20_000);

    // Nothing is due: Ben's Mini reads the room and leaves the site alone.
    expect(await ben.turn()).toMatchObject({ started: true });
    await new Promise((r) => setTimeout(r, 1500));
    expect(site.asked).toBe(1);

    site.text = SHUT;
    const now = asha.teamWatches.value[0];
    if (!now) throw new Error("no watch");
    expect(await asha.checkTeamWatch(now)).toBe("The page changed.");
    await until("the change at Ben's", () => ben.teamWatches.value[0]?.state?.n === 1, 20_000);
    expect(ben.teamWatches.value[0]?.state?.changes?.[0]).toMatchObject({ now: SHUT, task: true });
    await until("Ben told by his own Mini", async () => { await ben.turn(); await new Promise((r) => setTimeout(r, 400)); return (await ben.heard(row.id)) === 1; }, 30_000);
    await asha.turn();
    const task = await until("the task", () => ben.teamWatches.value[0]?.task?.task, 30_000);
    await Promise.all([asha.turn(), ben.turn()]);
    await new Promise((r) => setTimeout(r, 1500));
    const list = await ben.mini.call<{ tasks: { id: string; title: string; notes: string }[] }>("teamboard.tasks.list.v1", { query: "Tide tables" });
    expect(list.tasks).toMatchObject([{ id: task, title: "Page changed: Tide tables", notes: expect.stringContaining(SHUT) }]);
    expect(site).toMatchObject({ asked: 2, cookies: 0 });

    // Out of the team: his Mini lets the Browser do nothing there any more, its schedule included, and Asha's goes on.
    await t.admin("DELETE", `/workspaces/${t.workspace}/members/${t.of("Ben").id}`);
    await until("Ben out", () => ben.turn().then(() => false, (e: Error) => /no longer available/.test(e.message)), 40_000);
    expect(await asha.checkTeamWatch(await until("the watch", () => asha.teamWatches.value[0]))).toBe("No change since the last check.");
    expect(site.asked).toBe(3);
    for (const p of [asha, ben]) p.stop();
  }, 180_000);
});
