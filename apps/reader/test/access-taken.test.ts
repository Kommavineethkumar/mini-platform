import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  context: { workspace: "local:one" } as { workspace: string },
  /** Every host.fs call, in order: the op and the path. */
  calls: [] as { op: string; path: string; offset?: number }[],
  /** What a host.fs read or stat answers; return an error to refuse it. */
  answer: (() => undefined) as (op: string) => Error | undefined,
  /** A read held open by the test: resolve it to answer. */
  hold: null as null | { release: () => void },
  size: 6 * 1024 * 1024,
  openPdf: vi.fn(),
  source: null as null | { read(b: number, e: number): Promise<Uint8Array>; length: number },
}));
const refusal = () => Object.assign(new Error("Reader is not allowed to do that."), { code: "capability_not_granted" });
const bytes = (n: number) => Buffer.alloc(n, 7).toString("base64");
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return h.context; },
    cap: async (_cap: string, op: string, args: { path: string; offset: number; length: number }) => {
      h.calls.push({ op, path: args.path, offset: args.offset });
      if (h.hold) await new Promise<void>((r) => { h.hold = { release: r }; });
      const e = h.answer(op);
      if (e) throw e;
      return { content: bytes(args.length) };
    },
    fs: {
      stat: async (path: string) => { h.calls.push({ op: "stat", path }); const e = h.answer("stat"); if (e) throw e; return { kind: "file", size: h.size, mtime: 1 }; },
      read: async (path: string) => { h.calls.push({ op: "whole", path }); const e = h.answer("whole"); if (e) throw e; return bytes(h.size); },
    },
    typed: () => ({ call: async (name: string) => (name === "reader.library.list.v1" ? { documents: [] } : {}) }),
  },
}));
vi.mock("../src/pdf", async (importOriginal) => {
  const { pageItemsOf } = await importOriginal<typeof import("../src/pdf")>();
  class PdfPasswordError extends Error { constructor(readonly retry: boolean) { super("password"); } }
  return { openPdf: h.openPdf, PdfPasswordError, decodeBase64: (b: string) => Uint8Array.from(Buffer.from(b, "base64")), pageItemsOf };
});

import { agentHeld, agentPagesHeld, copyHeld, FOLDER_CAP, folderBack, folderLost, heldOpenLine, libraryTarget, pinsHeldLine, refusedAccess, takenBanner, whenWords } from "../src/accessTaken";
import { sidebarEntries, type Places } from "../src/place";
import { FolderGate } from "../src/folderGate";
import { ReaderSession } from "../src/session";
import { makeHandlers, type Ui } from "../src/handlers";
import { hostPath } from "../src/policy";
import { SLICE_BYTES } from "../src/ranged";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

const lost = { lost: [FOLDER_CAP], back: [] };
const back = { lost: [], back: [FOLDER_CAP] };
const AT = new Date(2026, 11, 13, 15, 32).getTime();
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const reads = () => h.calls.filter((c) => c.op === "read");

beforeEach(() => {
  h.context = { workspace: "local:one" };
  h.calls.length = 0; h.answer = () => undefined; h.hold = null; h.size = 6 * 1024 * 1024; h.source = null;
  h.openPdf.mockReset().mockImplementation(async (input: unknown) => {
    if (!(input instanceof Uint8Array)) h.source = input as typeof h.source;
    return {
      numPages: 3, getPageLabels: async () => null, getOutline: async () => null, getMetadata: async () => ({ info: {} }), destroy: async () => {},
      getPage: async () => ({ getTextContent: async () => ({ items: [] }), getViewport: () => ({ width: 100, height: 150 }), cleanup: () => {} }),
    };
  });
});

describe("what the Reader makes of the word", () => {
  it("follows only its folder, and an id on both sides says nothing", () => {
    expect(folderLost(lost)).toBe(true);
    expect(folderLost({ lost: ["storage.kv", "portal.api"], back: [] })).toBe(false);
    expect(folderLost({ lost: [FOLDER_CAP], back: [FOLDER_CAP] })).toBe(false);
    expect(folderBack(back)).toBe(true);
    expect(folderBack({ lost: [], back: ["shell.sidebar"] })).toBe(false);
    expect(folderBack({ lost: [FOLDER_CAP], back: [FOLDER_CAP] })).toBe(false);
  });

  it("reads only a missing grant as taken, not an older copy or another failure", () => {
    expect(refusedAccess({ code: "capability_not_granted" })).toBe(true);
    expect(refusedAccess({ code: "capability_not_declared" })).toBe(false);
    expect(refusedAccess({ code: "not_found" })).toBe(false);
    expect(refusedAccess(null)).toBe(false);
  });

  it("says what stopped, what stays on screen and where to allow it again", () => {
    const word = takenBanner({ by: "word", at: AT, context: null }, "slices", AT + 60_000);
    expect(word.title).toBe("Reader can no longer read this workspace's folder");
    expect(word.body).toBe("You took it back today at 15:32, so it stopped reading. The pages already read stay here; the rest of this PDF waits until access comes back. You can allow it again on Reader's page in the Library.");
    expect(word.held).toBeUndefined();
    expect(takenBanner({ by: "word", at: AT, context: null }, "whole", AT).body).toContain("The PDF open now stays here.");
    expect(takenBanner({ by: "word", at: AT, context: null }, "none", AT).body).not.toMatch(/stays here|pages already read/);
    const refused = takenBanner({ by: "refusal", at: AT, context: null, lookedAt: new Date(2026, 11, 13, 15, 40).getTime() }, "none", AT, "b.pdf");
    expect(refused.title).toBe("Reader is not allowed to read this workspace's folder");
    expect(refused.body).toBe("Mini did not allow it, so it stopped reading. It looked again at 15:40 and it is still not allowed. You can allow it on Reader's page in the Library.");
    expect(refused.held).toBe(heldOpenLine("b.pdf"));
    expect(heldOpenLine("b.pdf")).toBe("b.pdf was not opened. It can be opened once access comes back.");
    expect(whenWords(AT - 86_400_000, AT)).toBe("yesterday at 15:32");
    for (const v of [word, refused]) expect(`${v.title} ${v.body} ${v.held ?? ""} ${agentHeld()} ${copyHeld()}`).not.toMatch(/—|host\.fs|capability|granted/);
  });

  it("opens the Reader's own page in the Library, a new opening each press", () => {
    expect(libraryTarget(5)).toEqual({ app: "core", view: "library", params: { appId: "dev.mini.reader", section: "granted", n: 5 } });
  });
});

describe("the folder's gate", () => {
  const gate = (ws = { at: "w1" }) => new FolderGate<string>({ context: () => ws.at, same: (a, b) => a === b, now: () => AT });

  it("holds a slice while taken, asking nothing, and reads it once put back", async () => {
    const g = gate();
    const read = vi.fn(async (_o: number, n: number) => new Uint8Array(n));
    const held = g.hold(read, () => true);
    g.access(lost);
    expect(g.taken).toEqual({ by: "word", at: AT, context: "w1" });
    let done = false;
    const p = held(0, 4).then((b) => { done = true; return b; });
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(done).toBe(false);
    expect(g.held).toBe(1);
    g.access(back);
    expect((await p).length).toBe(4);
    expect(read).toHaveBeenCalledOnce();
    expect(g.taken).toBeNull();
  });

  it("ignores a word about another area", () => {
    const g = gate();
    expect(g.access({ lost: ["storage.kv"], back: [] })).toBe(false);
    expect(g.access({ lost: [], back: ["portal.api"] })).toBe(false);
    expect(g.closed).toBe(false);
  });

  it("does not carry a word into another workspace, and holds it again on coming back", async () => {
    const ws = { at: "w1" };
    const g = gate(ws);
    const read = vi.fn(async (_o: number, n: number) => new Uint8Array(n));
    const held = g.hold(read, () => true);
    g.access(lost);
    const p = held(0, 2);
    await settle();
    ws.at = "w2";
    g.contextChanged();
    expect(g.closed).toBe(false);
    await p;
    expect(read).toHaveBeenCalledOnce();
    ws.at = "w1";
    g.contextChanged();
    expect(g.closed).toBe(true);
  });

  it("closes on a refusal and asks once, not three times over", async () => {
    const g = gate();
    let allowed = false;
    const read = vi.fn(async (_o: number, n: number) => { if (!allowed) throw refusal(); return new Uint8Array(n); });
    const p = g.hold(read, () => true)(0, 3);
    await settle();
    expect(read).toHaveBeenCalledOnce();
    expect(g.taken?.by).toBe("refusal");
    allowed = true;
    g.access(back);
    expect((await p).length).toBe(3);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("asks again when a refusal crossed a put-back, and a late answer never undoes the word", async () => {
    const g = gate();
    let release!: (v: Uint8Array) => void;
    let fail!: (e: unknown) => void;
    const read = vi.fn()
      .mockImplementationOnce(() => new Promise<Uint8Array>((_, rej) => { fail = rej; }))
      .mockImplementationOnce(async (_o: number, n: number) => new Uint8Array(n))
      .mockImplementationOnce(() => new Promise<Uint8Array>((res) => { release = res; }));
    const held = g.hold(read, () => true);
    const first = held(0, 1);
    await tick();
    g.access(lost); g.access(back);
    fail(refusal());
    await first;
    expect(g.closed).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
    const late = held(1, 1);
    await tick();
    g.access(lost);
    release(new Uint8Array(1));
    await late;
    expect(g.taken?.by).toBe("word");
  });

  it("reads nothing for a PDF put away while its slice waited", async () => {
    const g = gate();
    let wanted = true;
    const read = vi.fn(async (_o: number, n: number) => new Uint8Array(n));
    g.access(lost);
    const p = g.hold(read, () => wanted)(0, 1);
    wanted = false;
    g.access(back);
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(read).not.toHaveBeenCalled();
  });

  it("looks again once: refused it says when, allowed the slices go on", async () => {
    const g = gate();
    const read = vi.fn(async (_o: number, n: number) => new Uint8Array(n));
    expect(await g.lookAgain(async () => {})).toBe("none"); // nothing asked while it may read
    g.access(lost);
    const p = g.hold(read, () => true)(0, 1);
    expect(await g.lookAgain(async () => { throw refusal(); })).toBe("still");
    expect(g.taken?.lookedAt).toBe(AT);
    expect(await g.lookAgain(async () => { throw new Error("offline"); })).toBe("none");
    expect(g.closed).toBe(true);
    expect(await g.lookAgain(async () => ({}))).toBe("open");
    await p;
    expect(read).toHaveBeenCalledOnce();
  });
});

describe("a big PDF read in slices when the folder is taken back", () => {
  async function opened() {
    const s = new ReaderSession();
    const st = await s.openPath("books/big.pdf");
    expect(st).toMatchObject({ status: "ready", transfer: "ranged", pages: 3 });
    expect(h.source).toBeTruthy();
    return s;
  }

  it("stops asking for further slices, keeps the pages read, and goes on where it stopped once put back", async () => {
    const s = await opened();
    const asked = reads().length;
    s.folder.access(lost);
    let got: Uint8Array | null = null;
    void must(h.source).read(SLICE_BYTES * 2, SLICE_BYTES * 2 + 10).then((b) => { got = b; });
    await settle();
    expect(reads()).toHaveLength(asked);
    expect(got).toBeNull();
    expect(s.state.status).toBe("ready");
    expect(s.state.error).toBe("");
    expect(s.folderTaken()).toBe(true);
    s.folder.access(back);
    await settle();
    expect(reads()).toHaveLength(asked + 1);
    expect(reads().at(-1)?.offset).toBe(SLICE_BYTES * 2);
    expect((got as Uint8Array | null)?.length).toBe(10);
    expect(s.state.status).toBe("ready");
  });

  it("puts nothing on screen as an error when a slice is refused with no word", async () => {
    const s = await opened();
    h.answer = (op) => (op === "read" ? refusal() : undefined);
    const asked = reads().length;
    void must(h.source).read(SLICE_BYTES, SLICE_BYTES + 1);
    await settle();
    expect(reads()).toHaveLength(asked + 1);
    expect(s.folder.taken?.by).toBe("refusal");
    expect(s.state).toMatchObject({ status: "ready", error: "" });
  });

  it("opens nothing from the folder while taken, keeps what is on screen and names what waits", async () => {
    const s = await opened();
    s.folder.access(lost);
    h.calls.length = 0;
    const st = await s.openPath("books/other.pdf");
    expect(h.calls).toEqual([]);
    expect(st).toMatchObject({ status: "ready", path: "books/big.pdf" });
    expect(s.heldOpen).toEqual({ path: "books/other.pdf", name: "other.pdf" });
    s.folder.access(back);
    expect(s.heldOpen).toBeNull();
  });

  it("says it is not allowed, not an error, when the first look is refused", async () => {
    h.answer = (op) => (op === "stat" ? refusal() : undefined);
    const s = new ReaderSession();
    const st = await s.openPath("books/big.pdf");
    expect(st.status).toBe("idle");
    expect(st.error).toBe("");
    expect(s.folder.taken?.by).toBe("refusal");
    expect(s.heldOpen?.name).toBe("big.pdf");
    expect(h.calls.filter((c) => c.op !== "stat")).toEqual([]);
  });

  it("puts away a PDF still opening when the word comes, and reads nothing for it after the put-back", async () => {
    const s = new ReaderSession();
    h.hold = { release: () => {} };
    const opening = s.openPath("books/big.pdf");
    await settle();
    expect(reads()).toHaveLength(1);
    s.folder.access(lost);
    expect(s.state.status).toBe("idle");
    expect(s.heldOpen?.name).toBe("big.pdf");
    const release = h.hold.release;
    h.hold = null;
    release();
    await settle();
    s.folder.access(back);
    await opening;
    await settle();
    expect(reads()).toHaveLength(1);
    expect(h.calls.filter((c) => c.op === "whole")).toEqual([]);
    expect(s.state.status).toBe("idle");
  });

  it("says a copy waits rather than reading while taken", async () => {
    const s = await opened();
    s.folder.access(lost);
    const asked = reads().length;
    await expect(s.bytes()).rejects.toThrow(copyHeld());
    expect(reads()).toHaveLength(asked);
  });

  it("looks again when asked by a showing, about the PDF open now", async () => {
    const s = await opened();
    s.folder.access(lost);
    h.calls.length = 0;
    h.answer = (op) => (op === "stat" ? refusal() : undefined);
    await s.lookAgain();
    expect(h.calls).toEqual([{ op: "stat", path: hostPath("books/big.pdf") }]);
    expect(s.folder.taken?.lookedAt).toBeTypeOf("number");
    h.answer = () => undefined;
    await s.lookAgain();
    expect(s.folderTaken()).toBe(false);
  });

  it("tells an agent in plain words, and asks the host nothing", async () => {
    const s = await opened();
    s.folder.access(lost);
    h.calls.length = 0;
    const ui = { view: () => "page", mode: () => "light" } as unknown as Ui;
    const handlers = makeHandlers(s, ui) as unknown as Record<string, (input: unknown) => Promise<unknown>>;
    await expect(must(handlers["reader.info.v1"])({ path: "books/other.pdf" })).rejects.toThrow(agentHeld());
    expect(h.calls).toEqual([]);
  });
});

// Round one hundred and twenty-four: round one hundred and fifteen's gap. An agent's action that needs pages not read yet is
// told why at once, and a pinned PDF's row says why its file is not checked.
describe("an agent's action that needs pages not read yet while the folder is taken", () => {
  /** The pages after the first wait for the test, then need a slice further into the file, as pdf.js reads a big PDF. */
  let pageWait: { promise: Promise<void>; open: () => void };
  const later = () => { let open = () => {}; const promise = new Promise<void>((r) => { open = r; }); return { promise, open }; };
  const text = (n: number) => ({ items: [{ str: `Page ${n} of the big paper, with words of its own to read.`, transform: [10, 0, 0, 10, 72, 700], width: 300, hasEOL: true }] });
  beforeEach(() => {
    pageWait = later();
    h.openPdf.mockImplementation(async (input: unknown) => {
      if (!(input instanceof Uint8Array)) h.source = input as typeof h.source;
      return {
        numPages: 3, getPageLabels: async () => null, getOutline: async () => null, getMetadata: async () => ({ info: {} }), destroy: async () => {},
        getPage: async (n: number) => ({
          getTextContent: async () => {
            if (n > 1) { await pageWait.promise; if (h.source) await h.source.read(SLICE_BYTES * 2, SLICE_BYTES * 2 + 10); }
            return text(n);
          },
          getViewport: () => ({ width: 600, height: 800 }), cleanup: () => {},
        }),
      };
    });
  });
  const ui = { view: () => "page", mode: () => "light", selectionText: () => "" } as unknown as Ui;
  const actions = (s: ReaderSession) => makeHandlers(s, ui) as unknown as Record<string, (input: unknown) => Promise<unknown>>;
  const action = (s: ReaderSession, name: string) => must(actions(s)[name]);

  it("says at once why, in plain words, and reads nothing; once put back the same action answers", async () => {
    const s = new ReaderSession();
    await s.openPath("books/big.pdf");
    expect(s.state.transfer).toBe("ranged");
    s.folder.access(lost);
    pageWait.open();
    await settle();
    h.calls.length = 0;
    await expect(action(s, "reader.text.v1")({})).rejects.toThrow(agentPagesHeld("big.pdf"));
    await expect(action(s, "reader.search.v1")({ query: "words" })).rejects.toThrow("The person took back Reader's access to this workspace's folder, so the rest of big.pdf cannot be read now");
    expect(h.calls).toEqual([]);
    s.folder.access(back);
    await settle();
    expect(reads().map((r) => r.offset)).toContain(SLICE_BYTES * 2); // the slice that waited is read, once put back
    const got = await action(s, "reader.text.v1")({}) as { text?: string };
    expect(JSON.stringify(got)).toContain("Page 3 of the big paper");
  });

  it("stops waiting and says why when the folder is taken while the action waits", async () => {
    const s = new ReaderSession();
    await s.openPath("books/big.pdf");
    const waiting = action(s, "reader.text.v1")({});
    let out: unknown = "waiting";
    waiting.then((v) => { out = v; }, (e: unknown) => { out = e; });
    await settle();
    expect(out).toBe("waiting");
    s.folder.access(lost);
    await settle();
    expect(String(out)).toContain(agentPagesHeld("big.pdf"));
  });

  it("says Reader is not allowed when a refusal with no word closed the gate", async () => {
    const s = new ReaderSession();
    await s.openPath("books/big.pdf");
    s.folder.refused(s.folder.seq);
    expect(s.folderTakenBy()).toBe("refusal");
    await expect(action(s, "reader.outline.v1")({})).rejects.toThrow(agentPagesHeld("big.pdf", "refusal"));
  });

  it("waits as before for a PDF read whole, which needs nothing more of the folder", async () => {
    h.size = 1024 * 1024;
    const s = new ReaderSession();
    await s.openPath("books/small.pdf");
    expect(s.state.transfer).toBe("whole");
    s.folder.access(lost);
    const answer = action(s, "reader.text.v1")({});
    pageWait.open();
    expect(JSON.stringify(await answer)).toContain("Page 2 of the big paper");
  });

  it("asks nothing more of a PDF whose text is already read", async () => {
    const s = new ReaderSession();
    await s.openPath("books/big.pdf");
    pageWait.open();
    await vi.waitFor(() => expect(s.state.model).toBeTruthy());
    s.folder.access(lost);
    h.calls.length = 0;
    expect(JSON.stringify(await action(s, "reader.search.v1")({ query: "paper" }))).toContain("big paper");
    expect(h.calls).toEqual([]);
  });

  it("words: the person's word, a refusal, and a PDF with no name", () => {
    expect(agentPagesHeld("b.pdf")).toBe("The person took back Reader's access to this workspace's folder, so the rest of b.pdf cannot be read now: its text waits until access comes back. They can allow it again on Reader's page in the Library.");
    expect(agentPagesHeld("b.pdf", "refusal")).toBe("Reader is not allowed to read this workspace's folder, so the rest of b.pdf cannot be read now. The person can allow it on Reader's page in the Library.");
    expect(agentPagesHeld("  ")).toContain("the rest of this PDF cannot");
  });
});

describe("the pinned PDFs' rows while the folder is taken", () => {
  const spot = (size: number) => ({ v: 1 as const, page: 1, y: 0, view: "page" as const, fit: "width" as const, zoom: 1, words: "", doc: { size, mtime: 1, pages: 3 }, at: 1 });
  const places: Places = { v: 1, pins: [{ path: "docs/a.pdf", title: "A", at: 1, spot: spot(10) }, { path: "b.pdf", title: "B", at: 2 }] };

  it("leads every row's line with why it is not checked, keeping what it showed", () => {
    expect(pinsHeldLine("word")).toBe("Not checked: access was taken back");
    expect(pinsHeldLine("refusal")).toBe("Not checked: Reader is not allowed to read the folder");
    const rows = sidebarEntries(places, (p) => (p.path === "docs/a.pdf" ? "moved" : null), undefined, undefined, pinsHeldLine("word"));
    expect(rows.map((r) => r.subtitle)).toEqual(["Not checked: access was taken back · Workspace folder", "Not checked: access was taken back · Changed since your spot · docs"]);
    expect(rows[1]?.actions.map((a) => a.id)).toContain("forgetSpot");
    expect(sidebarEntries(places, () => null).map((r) => r.subtitle)).toEqual(["Workspace folder", "docs"]);
  });
});
