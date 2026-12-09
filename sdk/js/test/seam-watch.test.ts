// @vitest-environment happy-dom
// Living seams, the parts that tell a paste or drop from another pane from one from outside Mini: what kind a transfer
// carries (read in the frame, never sent), `mini.seam.watch` reporting only what the app takes, and `seam.lifted`, which
// every frame sends when it copies or starts a drag (nothing about what).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseSeamLifted } from "@mini/types/seam";
import { installSeamLift, kindOfTransfer, makeSeam, takesText, watchClipboardWrites, SEAM_CROSSED_INTERVAL_MS } from "../src/seam";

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
  const el = (id: string) => document.getElementById(id)!;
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
    dispatch("copy", document.getElementById("p")!);
    expect(posts).toEqual([]);
    dispatch("copy", document.getElementById("p")!, true);
    expect(posts).toEqual([{ type: "seam.lifted", payload: { via: "copy" } }]);
  });

  it("a drag that starts says drag, its end says so, and a cancelled one says nothing", () => {
    const d = document.getElementById("drag")!;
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
    dispatch("dragstart", document.getElementById("drag")!);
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
    document.getElementById("drag")!.dispatchEvent(new Event("dragstart", { bubbles: true, cancelable: true }));
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: dt({ types: ["text/plain"], data: { "text/plain": "words" } }) });
    document.getElementById("ta")!.dispatchEvent(e);
    await tick(20);
    const seams = shell.fromApp.filter((m) => typeof m?.type === "string" && m.type.startsWith("seam."));
    expect(seams.map(({ type, via, kind, ended }) => ({ type, via, kind, ended }))).toEqual([
      { type: "seam.lifted", via: "drag", kind: undefined, ended: undefined },
      { type: "seam.crossed", via: undefined, kind: "text", ended: undefined },
    ]);
    expect(JSON.stringify(seams)).not.toContain("words");
    stop(); shell.close();
  });
});
