// @vitest-environment happy-dom
// Living seams, the parts that tell a paste or drop from another pane from one from outside Mini: what kind a transfer
// carries (read in the frame, never sent), `mini.seam.watch` reporting only what the app takes, and `seam.lifted`, which
// every frame sends when it copies or starts a drag (nothing about what).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseSeamLifted } from "@mini/types/seam";
import { installSeamLift, kindOfTransfer, makeSeam, takesText, watchClipboardWrites, SEAM_CROSSED_INTERVAL_MS } from "../src/seam";

/** The value, or a failed test: in place of a non-null assertion. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

type Fake = { types: string[]; files?: { type: string }[]; items?: { kind: string; type: string }[]; data?: Record<string, string> };
const dt = (f: Fake) => ({ types: f.types, files: f.files ?? [], items: f.items ?? [], getData: (t: string) => f.data?.[t] ?? "" }) as unknown as DataTransfer;

function fire(target: EventTarget, type: "paste" | "drop", f: Fake, handle?: (e: Event) => void): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, type === "paste" ? "clipboardData" : "dataTransfer", { value: dt(f) });
  if (handle) target.addEventListener(type, handle, { once: true });
  target.dispatchEvent(e);
  return e;
}

describe("kindOfTransfer", () => {
  it("tells the four kinds apart", () => {
    expect(kindOfTransfer(dt({ types: ["text/plain"], data: { "text/plain": "a line of text" } }))).toBe("text");
    expect(kindOfTransfer(dt({ types: ["text/plain"], data: { "text/plain": "  https://example.com/a?b=1 " } }))).toBe("link");
    expect(kindOfTransfer(dt({ types: ["text/plain", "text/uri-list"], data: { "text/plain": "Example" } }))).toBe("link");
    expect(kindOfTransfer(dt({ types: ["Files"], files: [{ type: "image/png" }] }))).toBe("image");
    expect(kindOfTransfer(dt({ types: ["Files"], files: [{ type: "image/png" }, { type: "application/pdf" }] }))).toBe("file");
    expect(kindOfTransfer(dt({ types: ["Files"], items: [{ kind: "file", type: "" }] }))).toBe("file");
    expect(kindOfTransfer(dt({ types: ["image/png"] }))).toBe("image");
    expect(kindOfTransfer(dt({ types: ["text/html"] }))).toBe("text");
  });
  it("a link with words around it is text, and a transfer with none of the four is nothing", () => {
    expect(kindOfTransfer(dt({ types: ["text/plain"], data: { "text/plain": "see https://example.com" } }))).toBe("text");
    expect(kindOfTransfer(dt({ types: ["application/x-mini-browser-tab"] }))).toBeNull(); // a private tab's drag: ids only
    expect(kindOfTransfer(dt({ types: ["text/plain"], data: { "text/plain": "   " } }))).toBeNull();
    expect(kindOfTransfer(null)).toBeNull();
  });
});

describe("takesText", () => {
  it("is an editable field, not a read-only one or a button", () => {
    const ta = document.createElement("textarea");
    const ro = document.createElement("textarea"); ro.readOnly = true;
    const input = document.createElement("input");
    const box = document.createElement("input"); box.type = "checkbox";
    const ce = document.createElement("div"); ce.setAttribute("contenteditable", "true");
    const inner = document.createElement("span"); ce.appendChild(inner);
    const off = document.createElement("div"); off.setAttribute("contenteditable", "false");
    expect([ta, ro, input, box, inner, off, document.createElement("button")].map(takesText)).toEqual([true, false, true, false, true, false, false]);
  });
});

describe("mini.seam.watch", () => {
  let sent: Record<string, unknown>[];
  let t: number;
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    sent = []; t = 10_000;
    document.body.innerHTML = '<textarea id="ta"></textarea><div id="list"></div><input id="ro" readonly>';
    stop = makeSeam((p) => sent.push(p), () => t, () => document).watch();
  });
  afterEach(() => { stop(); vi.useRealTimers(); });
  const el = (id: string) => must(document.getElementById(id), `#${id}`);
  const next = () => { vi.runAllTimers(); t += SEAM_CROSSED_INTERVAL_MS; };

  it("reports text pasted into a field, kinds only", () => {
    fire(el("ta"), "paste", { types: ["text/plain"], data: { "text/plain": "secret words" } });
    next();
    expect(sent).toEqual([{ kind: "text" }]);
    expect(JSON.stringify(sent)).not.toContain("secret");
  });

  it("reports a drop the app handles, with how it came", () => {
    fire(el("list"), "drop", { types: ["Files"], files: [{ type: "application/pdf" }] }, (e) => e.preventDefault());
    next();
    expect(sent).toEqual([{ kind: "file", via: "drop" }]);
  });

  it("leaves out what the app does not take", () => {
    fire(el("list"), "paste", { types: ["text/plain"], data: { "text/plain": "x" } }); // not a field, not handled
    next();
    fire(el("ro"), "paste", { types: ["text/plain"], data: { "text/plain": "x" } }); // read-only
    next();
    fire(el("ta"), "drop", { types: ["Files"], files: [{ type: "image/png" }] }); // a file the textarea cannot take
    next();
    expect(sent).toEqual([]);
  });

  it("stops when told to", () => {
    stop();
    fire(el("ta"), "paste", { types: ["text/plain"], data: { "text/plain": "x" } });
    next();
    expect(sent).toEqual([]);
  });
  it("leaves out what skip says to", () => {
    stop();
    let skip = true;
    stop = makeSeam((p) => sent.push(p), () => t, () => document).watch(undefined, { skip: () => skip });
    fire(el("ta"), "paste", { types: ["text/plain"], data: { "text/plain": "x" } });
    next();
    skip = false;
    fire(el("ta"), "paste", { types: ["text/plain"], data: { "text/plain": "x" } });
    next();
    expect(sent).toEqual([{ kind: "text" }]);
  });
  it("sends the app's landing token for Undo, asked before and after the app takes it, and only a token (Undo one item)", () => {
    stop();
    const order: string[] = [];
    let token: unknown = "n1";
    stop = makeSeam((p) => sent.push(p), () => t, () => document).watch(undefined, {
      landing: () => { order.push("before"); return () => { order.push("after"); return token as string; }; },
    });
    fire(el("ta"), "paste", { types: ["text/plain"], data: { "text/plain": "x" } }, () => order.push("app"));
    next();
    expect(order).toEqual(["before", "app", "after"]);
    token = "two words";
    fire(el("ta"), "paste", { types: ["text/plain"], data: { "text/plain": "x" } });
    next();
    token = null;
    fire(el("ta"), "drop", { types: ["text/plain"], data: { "text/plain": "x" } });
    next();
    expect(sent).toEqual([{ kind: "text", landing: "n1" }, { kind: "text" }, { kind: "text", via: "drop" }]);
  });
  it("still reports the crossing when the app's landing throws", () => {
    stop();
    stop = makeSeam((p) => sent.push(p), () => t, () => document).watch(undefined, { landing: () => () => { throw new Error("no"); } });
    fire(el("ta"), "paste", { types: ["text/plain"], data: { "text/plain": "x" } });
    next();
    expect(sent).toEqual([{ kind: "text" }]);
  });
});

describe("drops the SDK reports by itself (drags between panes)", () => {
  let sent: Record<string, unknown>[];
  let t: number;
  let seam: ReturnType<typeof makeSeam>;
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    sent = []; t = 50_000;
    document.body.innerHTML = '<textarea id="ta"></textarea><div id="list"></div>';
    seam = makeSeam((p) => sent.push(p), () => t, () => document);
    stop = seam.watchDrops(document);
  });
  afterEach(() => { stop(); vi.useRealTimers(); });
  const el = (id: string) => must(document.getElementById(id), `#${id}`);
  const next = () => { vi.runAllTimers(); t += SEAM_CROSSED_INTERVAL_MS; };

  it("reports a drop the app takes, by kind only, with no watch called", () => {
    fire(el("list"), "drop", { types: ["Files"], files: [{ type: "image/png" }] }, (e) => e.preventDefault());
    next();
    fire(el("ta"), "drop", { types: ["text/plain"], data: { "text/plain": "a private line" } });
    next();
    expect(sent).toEqual([{ kind: "image", via: "drop" }, { kind: "text", via: "drop" }]);
    expect(JSON.stringify(sent)).not.toContain("private");
  });

  it("never a paste, and never a drop the app leaves alone", () => {
    fire(el("ta"), "paste", { types: ["text/plain"], data: { "text/plain": "x" } });
    next();
    fire(el("list"), "drop", { types: ["text/plain"], data: { "text/plain": "x" } });
    next();
    expect(sent).toEqual([]);
  });

  it("leaves every drop to the app's own watch while one is on, so its skip holds, and comes back when it stops", () => {
    const unwatch = seam.watch(undefined, { skip: () => true }); // how an app reports nothing
    fire(el("ta"), "drop", { types: ["text/plain"], data: { "text/plain": "x" } });
    next();
    expect(sent).toEqual([]);
    unwatch();
    unwatch(); // a second stop changes nothing
    fire(el("ta"), "drop", { types: ["text/plain"], data: { "text/plain": "x" } });
    next();
    expect(sent).toEqual([{ kind: "text", via: "drop" }]);
  });

  it("a drop under a watch is reported once, not twice", () => {
    const unwatch = seam.watch();
    fire(el("ta"), "drop", { types: ["text/plain"], data: { "text/plain": "x" } });
    vi.runAllTimers();
    expect(sent).toEqual([{ kind: "text", via: "drop" }]);
    unwatch();
  });

  it("asks skip with the event, while its data can still be read", () => {
    const seen: string[] = [];
    const unwatch = seam.watch(undefined, { skip: (e) => { seen.push(`${e.type}:${(e.target as Element).id}:${kindOfTransfer((e as DragEvent).dataTransfer)}`); return (e.target as Element).id !== "ta"; } });
    fire(el("list"), "drop", { types: ["Files"], files: [{ type: "application/pdf" }] }, (e) => e.preventDefault());
    next();
    fire(el("ta"), "drop", { types: ["text/plain"], data: { "text/plain": "x" } });
    next();
    expect(seen).toEqual(["drop:list:file", "drop:ta:text"]);
    expect(sent).toEqual([{ kind: "text", via: "drop" }]);
    unwatch();
  });
});

describe("mini.seam.report", () => {
  it("sends the kind of a paste or drop event, or nothing when it carries none of the four", () => {
    const sent: Record<string, unknown>[] = [];
    let t = 0;
    const seam = makeSeam((p) => sent.push(p), () => t);
    const ev = (type: string, f: Fake) => { const e = new Event(type); Object.defineProperty(e, type === "paste" ? "clipboardData" : "dataTransfer", { value: dt(f) }); return e as ClipboardEvent; };
    expect(seam.report(ev("paste", { types: ["text/uri-list"] }))).toBe(true);
    t += SEAM_CROSSED_INTERVAL_MS;
    expect(seam.report(ev("drop", { types: ["application/x-mini-browser-tab"] }))).toBe(false);
    expect(seam.report(ev("drop", { types: ["image/jpeg"] }))).toBe(true);
    expect(sent).toEqual([{ kind: "link" }, { kind: "image", via: "drop" }]);
  });
});

describe("seam.lifted, sent by every frame", () => {
  let posts: { type: string; payload?: Record<string, unknown> }[];
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    posts = [];
    document.body.innerHTML = '<textarea id="ta">hello there</textarea><p id="p">plain</p><div id="drag" draggable="true"></div>';
    stop = installSeamLift({ post: (type, payload) => posts.push({ type, payload }) }, document);
  });
  afterEach(() => { stop(); vi.useRealTimers(); });
  const dispatch = (type: string, target: EventTarget = document.body, prevent = false) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    if (prevent) target.addEventListener(type, (x) => x.preventDefault(), { once: true });
    target.dispatchEvent(e);
    vi.runAllTimers();
  };

  it("a copy or cut with something selected says copy, and nothing about what", () => {
    const ta = document.getElementById("ta") as HTMLTextAreaElement;
    ta.focus(); ta.setSelectionRange(0, 5);
    dispatch("copy", ta);
    dispatch("cut", ta);
    expect(posts).toEqual([{ type: "seam.lifted", payload: { via: "copy" } }, { type: "seam.lifted", payload: { via: "copy" } }]);
  });

  it("a copy with nothing selected says nothing, unless the app wrote its own data", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    document.getSelection()?.removeAllRanges();
    dispatch("copy", must(document.getElementById("p"), "#p"));
    expect(posts).toEqual([]);
    dispatch("copy", must(document.getElementById("p"), "#p"), true);
    expect(posts).toEqual([{ type: "seam.lifted", payload: { via: "copy" } }]);
  });

  it("a drag that starts says drag, its end says so, and a cancelled one says nothing", () => {
    const d = must(document.getElementById("drag"), "#drag");
    dispatch("dragstart", d, true);
    expect(posts).toEqual([]);
    dispatch("dragend", d); // no drag of this frame's is under way
    dispatch("dragstart", d);
    dispatch("dragend", d);
    dispatch("dragend", d); // said once
    expect(posts.map((p) => p.payload)).toEqual([{ via: "drag" }, { via: "drag", ended: true }]);
  });

  it("a Clipboard API write says copy once it has gone through", async () => {
    const writes: string[] = [];
    const clip = { writeText: async (s: string) => { writes.push(s); }, write: async () => { throw new Error("denied"); } };
    const win = { navigator: { clipboard: clip } } as unknown as Window;
    let n = 0;
    const undo = watchClipboardWrites(win, () => n++);
    await clip.writeText("a link");
    await clip.write().catch(() => {});
    await Promise.resolve();
    expect(writes).toEqual(["a link"]);
    expect(n).toBe(1);
    undo();
    await clip.writeText("again");
    await Promise.resolve();
    expect(n).toBe(1);
  });

  it("stops when told to", () => {
    stop();
    dispatch("dragstart", must(document.getElementById("drag"), "#drag"));
    expect(posts).toEqual([]);
  });
});

describe("parseSeamLifted (shared with the shell)", () => {
  it("takes copy and drag, ended only on a drag, and drops anything else", () => {
    expect(parseSeamLifted({ via: "copy" })).toEqual({ via: "copy", ended: false });
    expect(parseSeamLifted({ via: "drag", ended: true, text: "x" })).toEqual({ via: "drag", ended: true });
    expect(parseSeamLifted({ via: "copy", ended: true })).toEqual({ via: "copy", ended: false });
    expect(parseSeamLifted({ via: "paste" })).toBeNull();
    expect(parseSeamLifted(null)).toBeNull();
  });
});

describe("through a ready mini", () => {
  it("every frame says seam.lifted by itself, and watch posts seam.crossed, both over the bridge", async () => {
    const { readyMini, tick } = await import("./harness");
    document.body.innerHTML = '<textarea id="ta">copy me</textarea><div id="drag" draggable="true"></div>';
    const { mini, shell } = await readyMini(() => ({ json: {} }), { document });
    const stop = mini.seam.watch();
    must(document.getElementById("drag"), "#drag").dispatchEvent(new Event("dragstart", { bubbles: true, cancelable: true }));
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: dt({ types: ["text/plain"], data: { "text/plain": "words" } }) });
    must(document.getElementById("ta"), "#ta").dispatchEvent(e);
    await tick(20);
    const seams = shell.fromApp.filter((m) => typeof m?.type === "string" && m.type.startsWith("seam."));
    expect(seams.map(({ type, via, kind, ended }) => ({ type, via, kind, ended }))).toEqual([
      { type: "seam.lifted", via: "drag", kind: undefined, ended: undefined },
      { type: "seam.crossed", via: undefined, kind: "text", ended: undefined },
    ]);
    expect(JSON.stringify(seams)).not.toContain("words");
    stop(); shell.close();
  });

  it("a frame whose app never calls watch still reports a drop it takes, as seam.crossed with the kind only", async () => {
    const { readyMini, tick } = await import("./harness");
    document.body.innerHTML = '<div id="zone"></div>';
    const { shell } = await readyMini(() => ({ json: {} }), { document });
    const zone = must(document.getElementById("zone"), "#zone");
    zone.addEventListener("drop", (x) => x.preventDefault(), { once: true });
    const e = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "dataTransfer", { value: dt({ types: ["text/uri-list", "text/plain"], data: { "text/plain": "https://a.invalid/secret" } }) });
    zone.dispatchEvent(e);
    await tick(20);
    const crossed = shell.fromApp.filter((m) => m?.type === "seam.crossed");
    expect(crossed.map(({ kind, via }) => ({ kind, via }))).toEqual([{ kind: "link", via: "drop" }]);
    expect(JSON.stringify(crossed)).not.toContain("secret");
    shell.close();
  });
});

describe("where a lift came from (round fifteen)", () => {
  let posts: { type: string; payload?: Record<string, unknown> }[];
  let stop: () => void;
  afterEach(() => { stop?.(); vi.useRealTimers(); });

  it("a copy and a drag start carry the app's place, read when they happen; the drag's end carries none", () => {
    vi.useFakeTimers();
    posts = [];
    document.body.innerHTML = '<div id="drag" draggable="true"></div>';
    const s = makeSeam(() => {}, () => 0, () => document);
    let id: string | null = "n_1";
    s.place(() => (id ? { noteId: id } : null));
    stop = installSeamLift({ post: (type, payload) => posts.push({ type, payload }) }, document, () => s.placeNow());
    const d = must(document.getElementById("drag"), "#drag");
    const copy = new Event("copy", { bubbles: true, cancelable: true });
    d.addEventListener("copy", (e) => e.preventDefault(), { once: true });
    d.dispatchEvent(copy);
    id = "n_2"; // changed after the copy: the copy keeps the place it was made in
    vi.runAllTimers();
    d.dispatchEvent(new Event("dragstart", { bubbles: true, cancelable: true }));
    vi.runAllTimers();
    d.dispatchEvent(new Event("dragend", { bubbles: true }));
    expect(posts.map((p) => p.payload)).toEqual([{ via: "copy", place: { noteId: "n_1" } }, { via: "drag", place: { noteId: "n_2" } }, { via: "drag", ended: true }]);
  });

  it("sends no place that could carry words, an address or a path, and none after it is stopped", () => {
    const s = makeSeam(() => {}, () => 0, () => document);
    let place: unknown = { q: "two words" };
    const off = s.place(() => place as never);
    expect(s.placeNow()).toBeUndefined();
    place = { url: "https://fixture.invalid" }; expect(s.placeNow()).toBeUndefined();
    place = { p: "a/b" }; expect(s.placeNow()).toBeUndefined();
    place = { noteId: "n_1", n: 2 }; expect(s.placeNow()).toEqual({ noteId: "n_1", n: 2 });
    s.place(() => { throw new Error("app bug"); });
    expect(s.placeNow()).toBeUndefined();
    off(); // an older stop does not take away the newer place
    s.place(() => ({ noteId: "n_3" }));
    expect(s.placeNow()).toEqual({ noteId: "n_3" });
    stop = () => {};
  });
});
