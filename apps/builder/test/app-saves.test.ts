// @vitest-environment happy-dom
// What happens when a built app cannot save (core/app/saving.ts, docs/design/builder-saves.md): the page of a real package over a
// pretend Mini that is away, slow, full or says no. Nothing is lost without a word, and what was typed is still there.
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAVE_LIMITS, saveQueue } from "../src/core/app/saving";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

const no = (status: number, message = "No.") => Object.assign(new Error(message), { status });

describe("the queue", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  /** A store that `refuses` some calls; `kv` is what it holds. */
  function make(refuses: (op: string, args: Record<string, unknown>) => Error | null = () => null) {
    const kv = new Map<string, unknown>();
    const calls: Array<{ op: string; keys: string[]; how: unknown }> = [];
    const queue = saveQueue(async (op, args, how) => {
      calls.push({ op, keys: op === "setMany" ? Object.keys(args.entries as object) : (args.keys as string[]), how });
      const err = refuses(op, args);
      if (err) throw err;
      if (op === "setMany") for (const [k, v] of Object.entries(args.entries as object)) kv.set(k, v);
      else for (const k of args.keys as string[]) kv.delete(k);
    }, SAVE_LIMITS);
    queue.open();
    return { queue, kv, calls };
  }

  it("sends the others when one value is refused, and says which is left", async () => {
    const { queue, kv } = make((_op, a) => (Object.values(a.entries as object).some((v) => String(v).length > 10) ? no(400, "value is larger than 1 MB") : null));
    for (let i = 0; i < 40; i++) queue.put(`k${i}`, i === 17 ? "x".repeat(11) : "ok");
    await queue.flush();
    expect(kv.size).toBe(39);
    expect(queue.state()).toMatchObject({ unsaved: 1, why: "big" });
    expect(queue.held("k")).toEqual([["k17", "x".repeat(11)]]);
    // Made shorter, it goes by itself.
    queue.put("k17", "short");
    await vi.advanceTimersByTimeAsync(SAVE_LIMITS.everyMs);
    expect(kv.get("k17")).toBe("short");
    expect(queue.state().unsaved).toBe(0);
  });

  it("goes on trying while Mini is away, and keeps the newest value and the removals", async () => {
    let away = true;
    const { queue, kv, calls } = make(() => (away ? new Error("Failed to fetch") : null));
    kv.set("old", 1);
    queue.put("a", 1);
    queue.drop("old");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(calls.length).toBeGreaterThan(20);
    queue.put("a", 2);
    expect(queue.state()).toMatchObject({ unsaved: 2, why: "away" });
    away = false;
    await vi.advanceTimersByTimeAsync(SAVE_LIMITS.retryMax);
    expect(Object.fromEntries(kv)).toEqual({ a: 2 });
    expect(queue.state()).toEqual({ unsaved: 0, why: null, message: "" });
  });

  it("never has two calls under way, so an older value cannot land on a newer one", async () => {
    let at = 0, most = 0;
    const kv = new Map<string, unknown>();
    const queue = saveQueue(async (_op, args) => {
      most = Math.max(most, ++at);
      await new Promise((r) => setTimeout(r, 500));
      at--;
      for (const [k, v] of Object.entries(args.entries as object)) kv.set(k, v);
    }, SAVE_LIMITS);
    queue.open();
    for (let i = 0; i < 20; i++) { queue.put("a", i); await vi.advanceTimersByTimeAsync(90); }
    await vi.advanceTimersByTimeAsync(3000);
    expect([most, kv.get("a")]).toEqual([1, 19]);
  });

  it("says that nothing arrives while a call hangs, and gives calls longer each time", async () => {
    const waits: unknown[] = [];
    const queue = saveQueue((_op, _args, how) => new Promise((_, fail) => { waits.push(how?.ms); setTimeout(() => fail(new Error("aborted")), how?.ms); }), SAVE_LIMITS);
    queue.open();
    queue.put("a", 1);
    await vi.advanceTimersByTimeAsync(SAVE_LIMITS.slowMs + 100);
    expect(queue.state()).toMatchObject({ unsaved: 1, why: "away" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(waits.slice(0, 3)).toEqual([15_000, 30_000, 60_000]);
  });

  it("sends what is left in calls that outlive the page, as far as a browser takes them", async () => {
    const { queue, calls } = make();
    queue.put("small", "a");
    queue.put("large", "b".repeat(70_000));
    queue.leave();
    expect(calls.map((c) => [c.keys, c.how])).toEqual([[["small"], { keepalive: true }], [["large"], { keepalive: false }]]);
  });

  it("sends a batch behind what waits, in parts, and leaves what is typed meanwhile for after it", async () => {
    const { queue, kv, calls } = make();
    kv.set("gone", 1);
    queue.put("a", 1);
    const heard: Array<[number, boolean]> = [];
    const done = queue.batch([...Array.from({ length: 700 }, (_, i): [string, unknown] => [`k${i}`, i]), ["gone", null]], (keys, sure) => { heard.push([keys.length, sure]); if (heard.length === 1) queue.put("k0", "typed"); });
    // As an app does that draws the new records before they are stored.
    queueMicrotask(() => queue.put("widget", "drawn"));
    await vi.advanceTimersByTimeAsync(SAVE_LIMITS.everyMs * 2);
    await done;
    expect(calls.map((c) => [c.op, c.keys.length])).toEqual([["setMany", 1], ["setMany", 500], ["setMany", 200], ["deleteMany", 1], ["setMany", 2]]);
    expect(heard).toEqual([[500, true], [200, true], [1, true]]);
    expect([kv.get("k0"), kv.size]).toEqual(["typed", 702]);
  });

  it("ends a batch at the first part that does not arrive, tries none of it again, and says whether it may be there", async () => {
    let err: Error | null = no(400, "value is larger than 1 MB");
    const { queue, kv, calls } = make((_op, a) => (Object.keys(a.entries as object).includes("k600") ? err : null));
    const many = Array.from({ length: 700 }, (_, i): [string, unknown] => [`k${i}`, i]);
    const heard: Array<[number, boolean]> = [];
    const hear = (keys: string[], sure: boolean) => void heard.push([keys.length, sure]);
    await expect(queue.batch(many, hear)).rejects.toThrow("larger than 1 MB");
    err = new Error("Failed to fetch");
    await expect(queue.batch(many, hear)).rejects.toThrow("Failed to fetch");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(heard).toEqual([[500, true], [500, true], [200, false]]);
    expect([kv.size, calls.length, queue.state().unsaved, queue.held("k")]).toEqual([500, 4, 0, []]);
  });

  it("takes no batch while an earlier change is not saved", async () => {
    const { queue, calls } = make(() => new Error("Failed to fetch"));
    queue.put("a", 1);
    await queue.flush();
    await expect(queue.batch([["b", 1]], () => undefined)).rejects.toThrow("could not save the last change yet");
    expect(calls.flatMap((c) => c.keys)).not.toContain("b");
  });

  it("writes nothing before what was saved has been read", async () => {
    const kv: string[] = [];
    const queue = saveQueue(async (_op, a) => { kv.push(...Object.keys(a.entries as object)); }, SAVE_LIMITS);
    queue.put("a", 1);
    queue.leave();
    await vi.advanceTimersByTimeAsync(5000);
    expect(kv).toEqual([]);
    queue.open();
    await vi.advanceTimersByTimeAsync(SAVE_LIMITS.soonMs);
    expect(kv).toEqual(["a"]);
  });
});

const HTML = `<!doctype html><html><head><title>Visits</title></head><body><main class="page"><input id="who"><textarea id="notes"></textarea><button id="add">Add</button><button id="long">Long</button></main>
<script type="application/json" data-mini-tables>{"visits":{"one":"visit","title":"who","fields":{"who":"text!","due":"date","photo":"file"}}}</script>
<script>const visits = mini.table("visits"); const box = document.getElementById("who"), notes = document.getElementById("notes");
notes.value = localStorage.getItem("app:notes") || ""; notes.addEventListener("input", () => localStorage.setItem("app:notes", notes.value));
document.getElementById("add").addEventListener("click", () => { visits.add({ who: box.value }); box.value = ""; });
window.visits = visits; mini.keepFile;</script></body></html>`;
const draft = () => ({ ...draftOf("live"), id: "com.acme.visits", name: "Visits", app: { html: HTML, header: { name: "Visits", description: "Visits", icon: "users", permissions: [] }, turns: [], head: 0 } }) as unknown as Draft;

describe("the page of an installed app", () => {
  let win: Window;
  /** What Mini answers: a status, or "away" for no answer at all. */
  let mode: number | "away";
  let kv: Map<string, unknown>;
  let toShell: Array<Record<string, unknown>>;
  let sent: Array<{ op: string; keepalive?: boolean }>;
  let message: string;
  /** What Mini waits for before it gives what was saved. */
  let slow: Promise<void> | null;
  const shell = { postMessage: (m: Record<string, unknown>) => void toShell.push(m) };
  beforeEach(() => {
    win = new Window({ url: "http://127.0.0.1:7561/apps/com.acme.visits/ui/index.html" });
    Object.defineProperty(win, "parent", { value: shell });
    mode = 200; kv = new Map(); toShell = []; sent = []; message = "Mini said no."; slow = null;
    vi.useFakeTimers();
  });
  afterEach(async () => { vi.useRealTimers(); await win.happyDOM.close(); });

  const say = (data: Record<string, unknown>) => win.dispatchEvent(new win.MessageEvent("message", { source: shell as never, data: { mini: 1, ...data } }));
  function boot() {
    const html = unzipStored(installPackage(draft()))["ui/index.html"] ?? "";
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter((s) => !/json/.test(s[1] ?? "")).map((s) => s[2] ?? "");
    win.document.write(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
    const answer = (status: number, body: unknown) => ({ ok: status === 200, status, headers: { get: () => null }, json: async () => body });
    const fetch = async (url: string, init: { body?: string; keepalive?: boolean }) => {
      const op = url.split("/").pop() ?? "", a = init.body ? JSON.parse(init.body) : {};
      if (!url.includes("/storage.kv/")) return answer(404, { error: { message: "Not found." } });
      sent.push({ op, ...(init.keepalive ? { keepalive: true } : {}) });
      if (mode === "away") throw new TypeError("Failed to fetch");
      if (mode !== 200) return answer(mode, { error: { message } });
      if (op === "getPrefix" && slow) await slow;
      if (op === "getPrefix") return answer(200, { entries: [...kv].filter(([k]) => k.startsWith(a.prefix)).map(([key, value]) => ({ key, value })) });
      if (op === "setMany") for (const [k, v] of Object.entries(a.entries)) kv.set(k, v);
      if (op === "deleteMany") for (const k of a.keys) kv.delete(k);
      return answer(200, op === "list" ? { keys: [...kv.keys()].filter((k) => k.startsWith(a.prefix)) } : { value: null });
    };
    const env = { window: win, globalThis: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch, MutationObserver: win.MutationObserver, WebSocket: undefined, navigator: win.navigator };
    new Function(...Object.keys(env), scripts[0] ?? "")(...Object.values(env));
    new Function("window", "document", "__mb", scripts[1] ?? "")(win, win.document, (win as unknown as { __mb: unknown }).__mb);
  }
  const init = () => say({ type: "init", hostUrl: "http://127.0.0.1:7561", token: "token-1", context: { workspace: "local:w" }, app: { id: "com.acme.visits", version: "0.1.0" } });
  const start = async () => { boot(); init(); await vi.advanceTimersByTimeAsync(100); };
  const el = <T = HTMLElement>(s: string) => win.document.querySelector(s) as unknown as T;
  const line = () => el<HTMLElement | null>("[data-mini-saves]")?.shadowRoot ?? null;
  const said = () => line()?.querySelector("section")?.textContent ?? "";
  const press = async (label: string) => {
    const b = [...(line()?.querySelectorAll("button") ?? [])].find((x) => x.textContent === label);
    if (!b) throw new Error(`no "${label}" in "${said()}"`);
    b.click();
    await vi.advanceTimersByTimeAsync(600);
  };
  const add = (who: string) => { el<HTMLInputElement>("#who").value = who; el("#add").click(); };
  const write = (text: string) => { el<HTMLTextAreaElement>("#notes").value = text; el("#notes").dispatchEvent(new win.Event("input") as unknown as Event); };
  const visits = () => [...kv].filter(([k]) => k.startsWith("tb:")).map(([, v]) => (v as { who: string }).who);

  // A new version of the app waits while someone is in the middle of typing (docs/design/builder-updates.md, "Getting the new version").
  describe("what is being typed", () => {
    const typed = () => toShell.filter((m) => m.type === "typing").map((m) => m.on);
    const key = async (s: string, value: string, kind = "input") => {
      const f = el<HTMLInputElement>(s);
      f.focus();
      f.value = value;
      f.dispatchEvent(new win.Event(kind, { bubbles: true }) as unknown as Event);
      await vi.advanceTimersByTimeAsync(0);
    };
    const later = () => vi.advanceTimersByTimeAsync(1100);
    const form = (inner = '<input id="name" value="Acme"><select id="stage"><option>New</option><option>Won</option></select>') => el("main").insertAdjacentHTML("beforeend", `<form id="edit">${inner}</form>`);

    it("counts words outside a form while the caret is in them, and no longer", async () => {
      await start();
      el<HTMLInputElement>("#who").focus();
      await later();
      expect(typed()).toEqual([]);
      await key("#who", "Harb");
      await key("#who", "Harbor");
      expect(typed()).toEqual([true]);
      el<HTMLInputElement>("#who").blur();
      await later();
      expect(typed()).toEqual([true, false]);
    });

    it("counts a form that was changed until it is sent, also when the caret is elsewhere", async () => {
      await start(); form();
      await key("#stage", "Won", "change");
      el("#stage").blur();
      await later();
      expect(typed()).toEqual([true]);
      el("#edit").dispatchEvent(new win.Event("submit", { bubbles: true }) as unknown as Event);
      await later();
      expect(typed()).toEqual([true, false]);
      // The next change in the same form starts from what was sent.
      await key("#name", "Acme Ltd");
      expect(typed()).toEqual([true, false, true]);
    });

    it("ends when the words are put back, emptied, or their form goes away", async () => {
      await start(); form();
      await key("#name", "Acme Ltd");
      await key("#name", "Acme");
      await later();
      expect(typed()).toEqual([true, false]);
      await key("#name", "Other");
      el("#edit").remove();
      await later();
      expect(typed()).toEqual([true, false, true, false]);
    });

    it("leaves out a search and what the app fills in itself", async () => {
      await start(); form('<input id="find" type="search"><input id="name">');
      await key("#find", "acme");
      el<HTMLInputElement>("#name").value = "Set by the app";
      await later();
      expect(typed()).toEqual([]);
    });
  });

  it("says nothing while saving works", async () => {
    await start();
    add("Harbor Dental"); write("Gate code");
    await vi.advanceTimersByTimeAsync(1000);
    expect([visits(), kv.get("ls:app:notes"), line()]).toEqual([["Harbor Dental"], "Gate code", null]);
    expect(toShell.some((m) => m.type === "unsaved")).toBe(false);
  });

  it("says that Mini does not answer, tells the shell, keeps both changes, and saves them when it is back", async () => {
    await start();
    mode = "away";
    add("Birch Street School"); write("Bring the projector");
    await vi.advanceTimersByTimeAsync(3000);
    expect(said()).toBe("Your latest changes aren't savedMini isn't answering. Keep this open: it saves them by itself when Mini is back.Try againCopy itHide");
    expect(toShell.filter((m) => m.type === "unsaved")).toEqual([{ mini: 1, type: "unsaved", on: true }]);
    await press("Try again");
    expect(said()).toContain("Your latest changes aren't saved");
    mode = 200;
    await press("Try again");
    expect([visits(), kv.get("ls:app:notes"), line()]).toEqual([["Birch Street School"], "Bring the projector", null]);
    expect(toShell.filter((m) => m.type === "unsaved").at(-1)).toMatchObject({ on: false });
  });

  it("copies what was typed, as words", async () => {
    await start();
    const wrote: string[] = [];
    Object.defineProperty(win.navigator, "clipboard", { value: { writeText: async (t: string) => void wrote.push(t) }, configurable: true });
    mode = "away";
    add("Birch Street School"); write("Bring the projector");
    await vi.advanceTimersByTimeAsync(3000);
    await press("Copy it");
    expect(wrote).toEqual(["who: Birch Street School\n\nBring the projector"]);
    expect(said()).toContain("Copied");
  });

  it("a note that is too large is said once, does not hold up the other changes, and goes when it is shorter", async () => {
    await start();
    mode = 400; message = "value is larger than 1 MB";
    write("x".repeat(2000));
    await vi.advanceTimersByTimeAsync(400);
    expect(said()).toContain("Your latest change isn't savedIt is more than Mini can keep in one place.");
    mode = 200;
    write("shorter");
    await vi.advanceTimersByTimeAsync(400);
    expect([kv.get("ls:app:notes"), line()]).toEqual(["shorter", null]);
  });

  it("a value Mini could never take is not sent, can be copied, and what was saved before stays", async () => {
    await start();
    write("short");
    await vi.advanceTimersByTimeAsync(400);
    const calls = sent.length;
    const long = "x".repeat(1_100_000);
    write(long);
    expect(said()).toContain("It is more than Mini can keep in one place.");
    expect([...(line()?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual(["Copy it", "Hide"]);
    await vi.advanceTimersByTimeAsync(5000);
    expect([sent.length, kv.get("ls:app:notes"), toShell.filter((m) => m.type === "unsaved").at(-1)]).toEqual([calls, "short", { mini: 1, type: "unsaved", on: true }]);
    write("shorter");
    await vi.advanceTimersByTimeAsync(400);
    expect([kv.get("ls:app:notes"), line(), toShell.filter((m) => m.type === "unsaved").at(-1)]).toEqual(["shorter", null, { mini: 1, type: "unsaved", on: false }]);
  });

  it("a page Mini no longer knows says how to go on, and saves with a new token", async () => {
    await start();
    mode = 401;
    add("Birch");
    await vi.advanceTimersByTimeAsync(3000);
    expect(said()).toContain("This app lost its connection to Mini. Copy what you need, then close the app and open it again.");
    mode = 200;
    say({ type: "token", token: "token-22" });
    await vi.advanceTimersByTimeAsync(100);
    expect([visits(), line()]).toEqual([["Birch"], null]);
  });

  it("a record that does not fit is said by Mini when the app's code does not, and the field keeps the text", async () => {
    await start();
    // A browser gives the page's error event the error itself; happy-dom's own reporting does not reach it.
    win.addEventListener("error", (e) => (e as unknown as Event).preventDefault());
    Object.assign(win.HTMLElement.prototype, { getBoundingClientRect: () => ({ height: 80 }) });
    const long = "z".repeat(700);
    el<HTMLInputElement>("#who").value = long;
    try { (win as unknown as { visits: { add(v: object): void } }).visits.add({ who: long }); } catch (error) { win.dispatchEvent(new win.ErrorEvent("error", { error, message: "x" } as never)); }
    await vi.advanceTimersByTimeAsync(10);
    expect(said()).toBe("That wasn't savedThe who can have up to 500 characters. This has 700.Got it");
    // The app's own message, with its Undo, moves up for it.
    const up = () => win.document.documentElement.style.getPropertyValue("--mini-saves");
    expect(up()).toBe("68px");
    expect(el<HTMLInputElement>("#who").value).toBe(long);
    await press("Got it");
    expect([line(), up()]).toEqual([null, ""]);
  });

  it("waits with the app while what was saved is not here, so nothing typed can go over it", async () => {
    kv.set("ls:app:notes", "from last week");
    mode = "away";
    await start();
    await vi.advanceTimersByTimeAsync(3000);
    expect(said()).toContain("What you saved isn't here yetMini isn't answering. Nothing is lost");
    mode = 200;
    await press("Try again");
    expect([el<HTMLTextAreaElement>("#notes").value, line()]).toEqual(["from last week", null]);
  });

  it("a slow start is not taken for a page outside Mini: what is typed after it is saved", async () => {
    boot();
    await vi.advanceTimersByTimeAsync(9000);
    init();
    await vi.advanceTimersByTimeAsync(200);
    add("Late");
    await vi.advanceTimersByTimeAsync(400);
    expect(visits()).toEqual(["Late"]);
  });

  it("when Mini closes the view or the page goes away, what was just typed still goes out", async () => {
    await start();
    write("first");
    await vi.advanceTimersByTimeAsync(100);
    write("typed and closed");
    sent = [];
    win.dispatchEvent(new win.Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([{ op: "setMany", keepalive: true }]);
    expect(kv.get("ls:app:notes")).toBe("typed and closed");
    write("told to go");
    say({ type: "lifecycle", state: "discarding" });
    await vi.advanceTimersByTimeAsync(0);
    expect(kv.get("ls:app:notes")).toBe("told to go");
  });

  it("a large import on its way holds the page open, without a word, until it is stored", async () => {
    await start();
    const closing = () => { const e = new win.Event("beforeunload", { cancelable: true }); win.dispatchEvent(e); return e.defaultPrevented; };
    add("One");
    expect(closing()).toBe(false);
    for (let i = 0; i < 300; i++) add(`Visit ${i}`);
    expect([closing(), said()]).toEqual([true, ""]);
    expect(toShell.filter((m) => m.type === "unsaved")).toEqual([{ mini: 1, type: "unsaved", on: true }]);
    await vi.advanceTimersByTimeAsync(1000);
    expect([closing(), visits().length]).toEqual([false, 301]);
    expect(toShell.filter((m) => m.type === "unsaved").at(-1)).toMatchObject({ on: false });
  });

  it("says that it is opening when what was saved takes a while to read, and then no more", async () => {
    boot();
    let go = () => {};
    slow = new Promise((r) => { go = r; });
    init();
    await vi.advanceTimersByTimeAsync(500);
    expect(line()).toBeNull();
    await vi.advanceTimersByTimeAsync(400);
    expect(said()).toBe("Opening what you saved…");
    expect(line()?.querySelector("section")?.getAttribute("role")).toBe("status");
    go();
    await vi.advanceTimersByTimeAsync(100);
    expect(line()).toBeNull();
  });

  it("can be put aside, and stays in reach; it moves into a dialog that opens", async () => {
    await start();
    mode = "away";
    add("Birch");
    await vi.advanceTimersByTimeAsync(3000);
    await press("Hide");
    expect(said()).toBe("Not saved");
    await press("Not saved");
    expect(said()).toContain("Try again");
    const d = win.document.createElement("dialog");
    d.setAttribute("open", "");
    win.document.body.append(d);
    await vi.advanceTimersByTimeAsync(50);
    expect(d.querySelector("[data-mini-saves]")).not.toBeNull();
    // An app that writes its whole page again does not take it away for good.
    win.document.body.innerHTML = "<main></main>";
    await vi.advanceTimersByTimeAsync(50);
    expect(el("[data-mini-saves]")).not.toBeNull();
  });
});
