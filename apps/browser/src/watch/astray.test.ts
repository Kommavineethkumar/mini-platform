import { afterEach, describe, expect, it, vi } from "vitest";
import { READ_SCRIPT } from "./core/page";
import { NEVER_KV_KEY } from "../core/lookAgain";
import { loadPage } from "./load";
import { blockedFor, watchActions, type Ctx } from "./worker";

// Where a page leads: a redirect, or its own script, to a site the organisation blocks or to the person's own network.
const PAGE = "https://shop.example/a", TEXT = `${"The hall is open every evening this week.\n".repeat(20)}Sold out`;
const blocked = (url: string) => new URL(url).hostname === "blocked.example";
function mini(answer: { status?: number; url?: string; body?: string }, at?: string) {
  const did: string[] = [];
  const cap = vi.fn(async (capability: string, op: string, args: any = {}): Promise<unknown> => {
    did.push(`${capability}/${op}`);
    switch (`${capability}/${op}`) {
      case "net.fetch/request": return { status: 200, url: args.url, headers: { "content-type": "text/html" }, size: 10, body: "<div id=root></div>", ...answer };
      case "host.webview/create": return { id: "wv_1" };
      case "host.webview/eval": return { result: args.script === READ_SCRIPT ? { ready: "complete", bytes: 1, url: at, title: "Router", text: TEXT, extra: [], data: [], password: false } : null };
      case "storage.kv/get": return { value: null };
      default: return {};
    }
  });
  return { cap, did };
}

describe("a page that leads elsewhere", () => {
  it.each([["a shell", 200], ["a sign-in", 401], ["a refusal", 403]])("is not opened once it has been sent on to a blocked site, which answers with %s", async (_what, status) => {
    const m = mini({ status, url: "https://blocked.example/x" }, "https://blocked.example/x");
    for (const via of [undefined, "page"] as const) expect(await loadPage(m, PAGE, { blocked, ...(via ? { via } : {}) })).toMatchObject({ ok: false, problem: "blocked" });
    expect(m.did).not.toContain("host.webview/create");
  });
  it.each([["https://blocked.example/x", "blocked"], ["http://192.168.1.1/", "not_public"], ["http://localhost:8080/admin", "not_public"]])("is closed unread when its own script goes to %s", async (at, problem) => {
    const m = mini({}, at), r = await loadPage(m, PAGE, { blocked });
    expect(r).toMatchObject({ ok: false, problem });
    expect(JSON.stringify(r)).not.toContain("Sold out");
    expect(m.did.filter((x) => x === "host.webview/eval")).toHaveLength(1);
    expect(m.did).toContain("host.webview/close");
  });
  it("is read as before when it stays on the public web", async () => {
    expect(await loadPage(mini({}, "https://shop.example/b"), PAGE, { blocked })).toMatchObject({ ok: true, reading: { url: "https://shop.example/b" } });
  });
});

/** The clock runs this many times as fast, so that nobody waits for a page that takes its time. */
const fast = (times: number) => { const now = Date.now, from = now(); vi.spyOn(Date, "now").mockImplementation(() => from + (now() - from) * times); };
afterEach(() => { vi.restoreAllMocks(); });

describe("a page opened out of sight", () => {
  /** An engine that keeps the page where it was: it reads as the shell its script left, and `list` says why. */
  function heldBack(stayedOut: string | undefined, text = "") {
    const opened: any[] = [];
    const cap = vi.fn(async (capability: string, op: string, args: any = {}): Promise<unknown> => {
      switch (`${capability}/${op}`) {
        case "net.fetch/request": return { status: 200, url: args.url, headers: { "content-type": "text/html" }, size: 10, body: "<div id=root></div>" };
        case "host.webview/create": opened.push(args); return { id: "wv_1" };
        case "host.webview/list": return { webviews: [{ id: "wv_0", stayedOut: "site" }, { id: "wv_1", ...(stayedOut ? { stayedOut } : {}) }] };
        case "host.webview/eval": return { result: args.script === READ_SCRIPT ? { ready: "complete", bytes: 1, url: PAGE, title: "Shop", text, extra: [], data: [], password: false } : null };
        case "storage.kv/get": return { value: null };
        default: return {};
      }
    });
    return { cap, opened };
  }
  it("tells the engine where it may not go: the person's own network and the organisation's list", async () => {
    const m = heldBack(undefined, TEXT), no = blockedFor({ policy: { browser: { blockedDomains: ["Blocked.example/x", "*.worse.example"] } } }, { kind: "person" });
    expect(await loadPage(m, PAGE, { blocked: no })).toMatchObject({ ok: true });
    expect(m.opened[0].stayOut).toEqual({ ownNetwork: true, sites: ["blocked.example", "*.worse.example"] });
  });
  it("is held to a site the list names as a whole address, and is opened", async () => {
    const m = heldBack(undefined, TEXT), no = blockedFor({ policy: { browser: { blockedDomains: ["https://blocked.example/", "münchen.example"] } } }, { kind: "person" });
    expect(await loadPage(m, PAGE, { blocked: no })).toMatchObject({ ok: true });
    expect(m.opened[0].stayOut).toEqual({ ownNetwork: true, sites: ["blocked.example", "xn--mnchen-3ya.example"] });
  });
  it("of a watch an agent set up may go only where the organisation lets an agent act, and a person's anywhere", async () => {
    const policy = { browser: { httpsOnly: true }, agent: { domains: ["shop.example", "*.docs.example"] } };
    for (const [kind, held] of [["agent", { only: ["shop.example", "*.docs.example"], httpsOnly: true }], ["person", { httpsOnly: true }]] as const) {
      const m = heldBack(undefined, TEXT); await loadPage(m, PAGE, { blocked: blockedFor({ policy }, { kind }) });
      expect(m.opened[0].stayOut).toEqual({ ownNetwork: true, ...held });
    }
  });
  it("of an agent's watch is held to a whole address on that list, and to no site at all when nothing on it is understood", () => {
    const of = (...domains: string[]) => blockedFor({ policy: { agent: { domains } } }, { kind: "agent" });
    expect(of("https://shop.example/", "docs.example.", "bad.example:8443").held).toEqual({ only: ["https://shop.example", "docs.example"] });
    expect([of("https://shop.example/")("https://shop.example/a"), of("https://shop.example/")("http://shop.example/a")]).toEqual([false, true]);
    expect(of("bad.example:8443").held).toEqual({ only: ["none.invalid"] });
    expect(of("bad.example:8443")("https://bad.example:8443/")).toBe(true);
    expect(blockedFor({ policy: { agent: { domains: ["bad.example:8443"] } } }, { kind: "person" }).held).toEqual({});
  });
  it.each([["site", "blocked"], ["ownNetwork", "not_public"], [undefined, "empty"]])("that was kept from an address (%s) and shows nothing says why: %s", async (why, problem) => {
    fast(20);
    expect(await loadPage(heldBack(why), PAGE)).toMatchObject({ ok: false, problem });
  });
  it("is given time while it is bare or says that it is loading, and is not read before", async () => {
    fast(10);
    const m = heldBack(undefined), cap = m.cap, menu = Array.from({ length: 30 }, (_, i) => `Menu ${i}`).join("\n"), at = Date.now();
    for (const until of [["", TEXT], ["Shop\nHome\nAbout us\nImprint", TEXT], ["Loading…", TEXT], [`${menu}\nLoading…`, `${menu}\n${TEXT}`]] as const) {
      const from = Date.now(), slow = async (c: string, op: string, args: any) => { const r: any = await cap(c, op, args); return op === "eval" && r.result ? { result: { ...r.result, text: until[Date.now() - from < 6_000 ? 0 : 1] } } : r; };
      expect(await loadPage({ cap: slow }, PAGE)).toMatchObject({ ok: true, reading: { lines: expect.arrayContaining(["Sold out"]) } });
    }
    expect(Date.now() - at).toBeLessThan(80_000);
  });
  it("that never gets further is read as it stands when it is a page all the same", async () => {
    fast(20);
    expect(await loadPage(heldBack(undefined, `${TEXT}\nLoading…`), PAGE)).toMatchObject({ ok: true });
    expect(await loadPage(heldBack(undefined, "Loading…"), PAGE)).toMatchObject({ ok: false, problem: "empty" });
  });
  it("whose own connection was refused never answers, and is not waited for until its time is up", async () => {
    const m = heldBack("ownNetwork"), cap = m.cap, from = Date.now();
    const deaf = vi.fn(async (c: string, op: string, args: unknown) => (op === "eval" ? { result: null } : cap(c, op, args)));
    expect(await loadPage({ cap: deaf }, PAGE)).toMatchObject({ ok: false, problem: "not_public" });
    expect(Date.now() - from).toBeLessThan(4_000);
  });
  it("is read as it stands when it has something to say all the same", async () => {
    expect(await loadPage(heldBack("ownNetwork", TEXT), PAGE)).toMatchObject({ ok: true, reading: { url: PAGE } });
  });
});

describe("a link that lets somebody in", () => {
  it.each(["https://app.example/magic-link/9f3ab2c4d5e6f7a8b9", "https://app.example/a?access_token=abc123"])("%s is neither watched nor asked for", async (url) => {
    const m = mini({}), ctx: Ctx = { cap: m.cap, actor: { kind: "user" } };
    for (const run of [watchActions["browser.watch.create.v1"], watchActions["browser.watch.try.v1"], watchActions["browser.prices.read.v1"]]) await expect(run({ url }, ctx)).rejects.toMatchObject({ code: "invalid_input", detail: { reason: "sign_in_link" } });
    expect(m.did).not.toContain("net.fetch/request");
  });
});

describe("a redirect", () => {
  const READ = `<title>Hall</title><p>${TEXT}</p>`;
  /** `ways`: where each address sends Mini on to. An address that is not in it is the page. */
  function site(ways: Record<string, string>, never: string[] = [], shown?: string[]) {
    const asked: string[] = [], did: string[] = [];
    let look = 0;
    const cap = vi.fn(async (capability: string, op: string, args: any = {}): Promise<unknown> => {
      did.push(`${capability}/${op}`);
      switch (`${capability}/${op}`) {
        case "net.fetch/request": {
          asked.push(args.url);
          expect(args.followRedirects).toBe(false);
          const to = ways[args.url];
          return to ? { status: 302, url: args.url, headers: { location: to }, size: 5, body: "" } : { status: 200, url: args.url, headers: { "content-type": "text/html" }, size: 10, body: shown ? "<div id=root></div>" : READ };
        }
        case "host.webview/create": return { id: "wv_1" };
        case "host.webview/eval": { const at = shown?.[Math.min(look++, shown.length - 1)]; return { result: args.script === READ_SCRIPT ? { ready: "complete", bytes: 1, url: at, title: "Hall", text: TEXT, extra: [], data: [], password: false } : null }; }
        case "storage.kv/get": return { value: args.key === NEVER_KV_KEY && never.length ? { v: 1, hosts: never } : null };
        default: return {};
      }
    });
    return { cap, asked, did };
  }

  it("is followed step by step, also when it is written short, and the page keeps the address it ended at", async () => {
    const m = site({ [PAGE]: "/b", "https://shop.example/b": "https://www.shop.example/c" });
    expect(await loadPage(m, PAGE)).toMatchObject({ ok: true, bytes: 20, reading: { url: "https://www.shop.example/c" } });
    expect(m.asked).toEqual([PAGE, "https://shop.example/b", "https://www.shop.example/c"]);
  });
  it("to a site the organisation blocks is not taken: that site is never asked", async () => {
    const m = site({ [PAGE]: "/b", "https://shop.example/b": "https://blocked.example/x" });
    expect(await loadPage(m, PAGE, { blocked })).toMatchObject({ ok: false, problem: "blocked" });
    expect(m.asked).toEqual([PAGE, "https://shop.example/b"]);
    expect(m.did).not.toContain("host.webview/create");
  });
  it("that goes round and round ends", async () => {
    const m = site({ [PAGE]: PAGE });
    expect(await loadPage(m, PAGE, { allowed: { loadMs: 600, loadBytes: 1e6 } })).toMatchObject({ ok: false });
    expect(m.asked).toHaveLength(6);
  });
  it("to a site the person never keeps gives nothing of it, and one through it is no trouble", async () => {
    const ends = site({ [PAGE]: "https://diary.example/x" }, ["diary.example"]), r = await loadPage(ends, PAGE);
    expect(r).toEqual({ ok: false, problem: "never_kept", bytes: 15 });
    expect(ends.did).not.toContain("host.webview/create");
    const passes = site({ [PAGE]: "https://diary.example/x", "https://diary.example/x": "https://shop.example/b" }, ["diary.example"]);
    expect(await loadPage(passes, PAGE)).toMatchObject({ ok: true, reading: { url: "https://shop.example/b" } });
  });
  it("made by the page's own script is held to the same list", async () => {
    const ends = site({}, ["diary.example"], ["https://diary.example/x"]), r = await loadPage(ends, PAGE);
    expect(r).toMatchObject({ ok: false, problem: "never_kept" });
    expect(JSON.stringify(r)).not.toContain("Sold out");
    expect(await loadPage(site({}, ["diary.example"], ["https://diary.example/x", "https://shop.example/b"]), PAGE)).toMatchObject({ ok: true, reading: { url: "https://shop.example/b" } });
  });
  it("to a sign-in on such a site still says that the page asks for a sign-in", async () => {
    const door = "https://accounts.google.com/signin";
    expect(await loadPage(site({ [PAGE]: door }, [], [door]), PAGE)).toMatchObject({ ok: false, problem: "sign_in" });
  });
  it("is not even looked for once the page's own site is on the list", async () => {
    const m = site({}, ["shop.example"]);
    expect(await loadPage(m, PAGE)).toEqual({ ok: false, problem: "never_kept", bytes: 0 });
    expect(m.asked).toEqual([]);
  });
});
