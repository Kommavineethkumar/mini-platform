// Team highlights: two people's Readers in one test, each the whole App over that person's own `mini` with its own copy of
// the modules. The page scroller is a stand-in: it draws each mark as its button, and says what is "selected" when a test asks.
// `makeSpace` is a shared space without a Portal: it records who wrote each entry, as the Portal does. The test with a real
// Portal is team-marks.two-people.integration.test.tsx.
import { vi } from "vitest";
import type { PdfDocument } from "../src/pdf";
import type { PageScrollerProps } from "../src/view/PageScroller";
import { scopeOf, type FakeScope } from "./live-kit";
import { synthPdf } from "./synth-pdf";

export const LINES = ["The launch is on Monday.", "The budget is agreed.", "Ravi signs the contract."];
export const PDF = synthPdf([{ lines: LINES }, { lines: ["The second page."] }]);
export const KEY = "acct_fixture/org_fixture/ws_fixture/prj_fixture";
type Raw = { id: string; value: unknown; by: string; at: number; seq: number };
type Op = { op: string; id: string; value?: unknown };
type Status = "live" | "offline" | "closed";

export function makeSpace() {
  const docs = new Map<string, Map<string, Raw>>(), windows = new Set<() => void>();
  let seq = 0, last = 0, refuse: string | null = null, dropped = false, held: Promise<void> | null = null;
  const waiting: (() => void)[] = [];
  const doc = (key: string) => { const d = docs.get(key) ?? new Map<string, Raw>(); docs.set(key, d); return d; };
  const tell = () => { for (const w of [...windows]) w(); };
  const write = (key: string, by: string, ops: Op[]) => {
    for (const o of ops) {
      if (o.op === "del") doc(key).delete(o.id);
      else {
        last = Math.max(last + 1, Date.now());
        // Through JSON, as over the wire, with its keys in another order.
        doc(key).set(o.id, { id: o.id, value: turned(JSON.parse(JSON.stringify(o.value))), by, at: last, seq: ++seq });
      }
    }
    tell();
  };
  const opened: { name: string; opts: unknown }[] = [], batches: { by: string; ops: Op[] }[] = [];

  function collab(first: FakeScope) {
    let scope = first;
    const scopes = new Set<(s: FakeScope) => void>();
    const rooms = new Set<{ scope: FakeScope; close(): void; become(s: Status): void }>();
    return {
      scope: () => scope,
      onScope(cb: (s: FakeScope) => void) { scopes.add(cb); return () => { scopes.delete(cb); }; },
      open: () => rooms.size,
      become(s: Status) { for (const r of rooms) r.become(s); },
      moveTo(next: FakeScope) { scope = next; for (const r of [...rooms]) if (r.scope.key !== next.key) r.close(); for (const cb of [...scopes]) cb(next); },
      async room(name: string, opts: unknown) {
        opened.push({ name, opts });
        const at = scope, key = at.key, me = at.self?.id ?? "", subs = new Map<string, Set<() => void>>();
        let status: Status = "live";
        const fire = (e: string) => { for (const cb of [...subs.get(e) ?? []]) cb(); };
        const heard = () => { if (status === "live") fire("change"); };
        windows.add(heard);
        // `ifSeq` as the Portal has it: the entry must be that one still, and 0 is "there is none". Looked at and written in one go.
        const batch = async (ops: Op[], ifSeq?: number, o?: { onApplied?(index: number, seq: number): void }) => {
          await (held ?? Promise.resolve());
          if (!at.capabilities.canWrite) throw Object.assign(new Error("read only"), { code: "x", collabCode: "collab_forbidden" });
          if (refuse) throw Object.assign(new Error("refused"), { code: "x", collabCode: refuse });
          const send = () => {
            if (ifSeq !== undefined && ops.some((op) => (doc(key).get(op.id)?.seq ?? 0) !== ifSeq)) throw Object.assign(new Error("changed"), { code: "x", collabCode: "collab_conflict" });
            batches.push({ by: me, ops });
            write(key, me, ops);
          };
          // As the SDK does: a write that finds no connection is kept, and goes out when it is back.
          if (dropped) { waiting.push(send); return; }
          send();
          ops.forEach((_, i) => { o?.onApplied?.(i, seq); });
        };
        const room = {
          name, scope: at, readOnly: !at.capabilities.canWrite,
          get status() { return status; },
          get: (id: string) => doc(key).get(id), entries: () => [...doc(key).values()], arrangement: () => ({}), presence: () => [], setPresence: () => {},
          batch: (ops: Op[], o?: { onApplied?(index: number, seq: number): void }) => batch(ops, undefined, o),
          update: async (id: string, value: unknown, o: { ifSeq?: number } = {}) => { await batch([{ op: "set", id, value }], o.ifSeq); return doc(key).get(id); },
          remove: (id: string, o: { ifSeq?: number } = {}) => batch([{ op: "del", id }], o.ifSeq),
          subscribe(e: string, cb: () => void) { const s = subs.get(e) ?? new Set(); subs.set(e, s.add(cb)); return () => { s.delete(cb); }; },
          become(s: Status) { status = s; fire("status"); if (s === "live") fire("change"); },
          close() { if (status === "closed") return; status = "closed"; windows.delete(heard); rooms.delete(room); fire("status"); },
        };
        rooms.add(room);
        return room;
      },
    };
  }
  return { collab, opened, batches, write, entries: (key = KEY) => [...doc(key).values()], refuse: (code: string | null) => { refuse = code; }, /** Writes wait for this before they go out. */ hold: (until: Promise<void> | null) => { held = until; }, drop: (on: boolean) => { dropped = on; if (!on) for (const send of waiting.splice(0)) send(); } };
}
const turned = (v: unknown): unknown => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, turned(x)])) : v);

export const personScope = (name: string, over: Partial<FakeScope> = {}): FakeScope => scopeOf({ key: KEY, self: { id: name.toLowerCase(), name }, label: { workspace: "Studio" }, ...over });
export const viewer: Partial<FakeScope> = { role: "viewer", capabilities: { canRead: true, canWrite: false, canArrange: false, isPersonal: false } };

/** `mini` for one person, with the storage of their own computer. */
export function fakeMini(space: ReturnType<typeof makeSpace>, scope: FakeScope, settings: Record<string, unknown> = { labsTeamMarks: true }, disk = new Map<string, unknown>()) {
  const on = new Map<string, Set<(v: unknown) => void>>(), toasts: string[] = [], collab = space.collab(scope);
  const context = { account: "acct_fixture", workspace: scope.workspaceId, org: "org_fixture" };
  return {
    toasts, disk, collab, context, settings, theme: "light", view: { params: {}, slot: "full-page" },
    kv: {
      get: async (k: string, ws: string) => structuredClone(disk.get(`${ws}|${k}`) ?? null),
      set: async (k: string, v: unknown, ws: string) => { disk.set(`${ws}|${k}`, structuredClone(v)); },
      delete: async (k: string, ws: string) => { disk.delete(`${ws}|${k}`); },
    },
    on: (e: string, cb: (v: unknown) => void) => { const s = on.get(e) ?? new Set(); on.set(e, s.add(cb)); return () => { s.delete(cb); }; },
    emit(e: string, v: unknown) { for (const cb of [...on.get(e) ?? []]) cb(v); },
    handle: () => () => {}, ui: { setTitle: () => {}, toast: (t: string) => { toasts.push(t); }, openView: () => {} },
    intents: { initial: () => null }, typed: () => ({ call: async (id: string) => (id === "reader.library.list.v1" ? { documents: [] } : id === "reader.prefs.get.v1" ? { prefs: {} } : {}) }),
  };
}

export interface Page {
  root: HTMLElement;
  all(q: string): HTMLElement[];
  button(name: string | RegExp): HTMLButtonElement | undefined;
  press(name: string | RegExp): Promise<void>;
  key(el: Element | null | undefined, key: string): Promise<void>;
  type(el: Element | null | undefined, text: string): Promise<void>;
  /** Waits until the page (dialogs too) says it. */
  says(text: string): Promise<void>;
  more(): Promise<string[]>;
  /** Selects a line of page 1 and presses E. */
  highlight(line: number): Promise<void>;
  /** Told to a screen reader last. */
  said(): string;
  jumps: unknown[];
  leave(): Promise<void>;
}

/** The Reader as one person, with the PDF of their folder open. Their file may have any name. `params`: opened at something else. */
export async function openReader(mini: object, path: string, bytes: Uint8Array = PDF, params: object = { path }, first = ".pages"): Promise<Page> {
  vi.resetModules();
  const picked = { line: 0 }, jumps: unknown[] = [];
  const fs = { stat: async () => ({ kind: "file", size: bytes.byteLength, mtime: 1 }), read: async () => Buffer.from(bytes).toString("base64") };
  const seen = new Proxy(mini, { get: (t, k) => (k === "fs" ? fs : k === "view" ? { ...Reflect.get(t, k) as object, params } : Reflect.get(t, k)) });
  vi.doMock("@mini/sdk", async (load) => ({ ...await load<object>(), mini: seen }));
  vi.doMock("../src/view/PageScroller", async () => {
    const [{ useLayoutEffect }, { h }] = await Promise.all([import("preact/hooks"), import("preact")]);
    return { PageScroller: ({ handle, study }: PageScrollerProps) => {
      useLayoutEffect(() => {
        handle({
          scrollToPage: (n: number, at: unknown) => { jumps.push([n, at]); }, showMark: () => {}, light: () => {},
          excerpt: () => ({ page: 1, quote: LINES[picked.line] ?? "", rects: [{ x: 0.1, y: 0.1 + picked.line * 0.1, w: 0.5, h: 0.02 }] }),
        } as never);
        return () => handle(null);
      }, []);
      return h("div", { class: "pages" }, h("div", { class: "page", "data-page": "1" }, LINES.map((l) => h("span", { key: l }, l))), study?.marks.map((m) => h("button", { type: "button", key: m.id, class: "mark", "data-peer-hue": m.peer?.hue, "data-glyph": m.peer?.glyph, "data-slot": m.peer?.slot, "aria-label": m.label, onClick: () => study.onPick(m.id) })));
    } };
  });
  vi.doMock("../src/pdf", async (load) => {
    const actual = await load<typeof import("../src/pdf")>();
    const [{ pathToFileURL }, { resolve }, vendor] = await Promise.all([import("node:url"), import("node:path"), import("../vendor/pdfjs/pdf.min.mjs")]);
    const pdf = vendor as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
    pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
    return { ...actual, openPdf: (b: Uint8Array) => pdf.getDocument({ data: b.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise };
  });
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  // Fetched on demand in the app; here before the next person's modules take the place of these.
  await Promise.all([import("../src/team/TeamMarks"), import("../src/ReviewPanel"), import("../src/looks/Looks"), import("../src/looks/ReviewsHere"), import("../src/tasks/ReviewTasks"), import("../src/reviewwork/ReviewWork")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(App, {}), root); });
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const all = (q: string) => [...root.querySelectorAll<HTMLElement>(q)];
  const button = (want: string | RegExp) => (all("button") as HTMLButtonElement[]).find((b) => (typeof want === "string" ? name(b) === want : want.test(name(b))));
  const wait = <T,>(what: string, read: () => T) => vi.waitFor(() => { const v = read(); if (!v) throw new Error(`No ${what} in: ${root.textContent}`); return v as NonNullable<T>; }, { timeout: 10_000, interval: 30 });
  const page: Page = {
    root, all, button, jumps,
    press: async (want) => { const b = await wait(`button ${want}`, () => { const x = button(want); return x?.disabled ? undefined : x; }); await act(async () => { b.focus(); b.click(); }); },
    key: async (el, key) => { if (!el) throw new Error(`Nothing to press ${key} on`); await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); },
    type: async (el, text) => { if (!el) throw new Error("Nothing to type in"); const box = el as HTMLTextAreaElement; await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); }); },
    says: async (text) => { await wait(`“${text}”`, () => root.textContent?.includes(text)); },
    more: async () => {
      if (!root.querySelector('[role="menu"]')) await page.press("More");
      return (await wait("menu", () => root.querySelectorAll('[role="menuitem"]').length ? all('[role="menuitem"]') : null)).map((b) => b.textContent?.trim() ?? "");
    },
    highlight: async (line) => {
      picked.line = line;
      const had = all(".study-card").length, words = all(".page span")[line], sel = window.getSelection();
      if (!words || !sel) throw new Error("No such line");
      await act(async () => { sel.selectAllChildren(words); document.dispatchEvent(new Event("selectionchange")); await new Promise((r) => setTimeout(r, 400)); });
      await act(async () => { words.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true, cancelable: true })); });
      await wait("new card", () => all(".study-card").length > had);
    },
    said: () => all('[aria-live="polite"], [role="status"]').map((e) => e.textContent).join(" | "),
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
  };
  await wait("pages", () => root.querySelector(first));
  return page;
}
