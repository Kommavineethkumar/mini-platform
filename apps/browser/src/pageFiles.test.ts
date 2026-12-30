// "Save files from this page", saving: where the files are asked for, what is said, and what the tab's own page never does. The host is
// a small stand-in: each address either comes as a download, is shown, is a page, or never answers.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WebviewEvent } from "./webview";

type Site = "sends" | "shows" | "page" | "silent" | "breaks" | "drops";
const site: Record<string, Site> = {};
const listeners = new Set<(e: WebviewEvent) => void>();
const emit = (id: string, event: string, more: object = {}) => { for (const l of [...listeners]) l({ type: "webview.event", id, event, ...more } as WebviewEvent); };
let docs: Record<string, { href: string; type: string; marks: Set<string> }> = {};
let presses: { id: string; url: string; name: string }[] = [];
let held: (() => void)[] = [];
let hold = false, n = 0, most = 0, running = 0;
const disk = new Set<string>();

const send = (id: string, url: string, asks = "") => {
  const name = asks || (new URL(url).pathname.split("/").pop() ?? ""), ext = name.replace(/^.*(?=\.)/, "");
  let path = `/dl/${name}`;
  for (let i = 1; disk.has(path); i++) path = `/dl/${name.slice(0, -ext.length)} (${i})${ext}`;
  running++; most = Math.max(most, running);
  emit(id, "download", { state: "started", url, path, filename: path.slice(4) });
  const end = () => {
    running--;
    const ok = site[url] !== "breaks" && !disk.has(path);
    if (ok) disk.add(path);
    emit(id, "download", { state: ok ? "completed" : "failed", url, path: ok ? path : null });
  };
  if (hold) held.push(end); else setTimeout(end, 5);
};
const text = (s: string, re: RegExp): string => { const m = re.exec(s); return m?.[1] ? JSON.parse(m[1]) as string : ""; };
const wv = {
  onEvent: (f: (e: WebviewEvent) => void) => { listeners.add(f); return () => listeners.delete(f); },
  create: vi.fn(async (_a: Record<string, unknown>) => { const id = `side${++n}`; docs[id] = { href: "about:blank", type: "text/html", marks: new Set() }; setTimeout(() => emit(id, "loaded", { url: "about:blank" }), 1); return { id }; }),
  close: vi.fn(async (_id: string) => ({})), stop: vi.fn(async () => ({})), cancelDownload: vi.fn(async () => ({ ok: true })), answerAuth: vi.fn(async () => ({})), list: vi.fn(async () => ({ webviews: [] })),
  navigate: vi.fn(async (id: string, url: string) => {
    const what = site[url] ?? "sends";
    if (what === "sends" || what === "breaks") send(id, url);
    else if (what === "drops") emit(id, "loaded", { url: "about:blank" });
    else if (what !== "silent") docs[id] = { href: url, type: what === "page" ? "text/html" : "application/pdf", marks: new Set() };
    return {};
  }),
  eval: vi.fn(async (id: string, s: string): Promise<unknown> => {
    docs[id] ??= { href: "https://uni.example/course", type: "text/html", marks: new Set() };
    const d = docs[id];
    if (s.includes("'download',")) {
      const url = text(s, /a\.href=("(?:[^"\\]|\\.)*")/), name = text(s, /'download',("(?:[^"\\]|\\.)*")/);
      presses.push({ id, url, name });
      if (site[url] !== "silent") send(id, url, name);
      return true;
    }
    if (s.includes("'HEAD'")) { const url = text(s, /'HEAD',("(?:[^"\\]|\\.)*")/); return [200, site[url] === "page" ? "text/html" : "application/pdf", ""]; }
    if (s.includes("document.contentType")) return d.marks.has(text(s, /window\[("[^"]+")\]/)) ? null : [d.href, d.type, new URL(d.href).origin];
    if (s.startsWith("(window[")) { d.marks.add(text(s, /window\[("[^"]+")\]/)); return true; }
    return true;
  }),
};
const kvSet = vi.fn(async (_k: string, _v: unknown) => {});
vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => "desktop", viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}), ready: async () => ({}),
  mini: { on: () => () => {}, context: { workspace: "personal" }, kv: { get: async () => undefined, set: kvSet, list: async () => [], delete: async () => {} }, ui: { toast: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), intents: { send: vi.fn() } },
}));

const F = await import("./pageFiles");
const L = await import("./live");
const P = await import("./pages");
const S = await import("./state");
const O = await import("./orgPolicy");
const { capturePageActionSource } = await import("./integrations");
import type { PageFile, PageFiles } from "./core/pageFiles";

const file = (id: number, url: string, more: Partial<PageFile> = {}): PageFile => ({ id, url, name: new URL(url).pathname.split("/").pop() ?? "", words: "", kind: "documents", type: "PDF", own: url.startsWith("https://uni.example/"), ...more });
const tab = (id: string, more: object = {}) => ({ id, url: "https://uni.example/course", title: "Course", pinned: false, private: false, agent: false, lastActive: 1, ...more });
const source = () => { const s = capturePageActionSource("a"); if (!s) throw new Error("no page"); return s; };
const finished = async (ms = 8000) => { await vi.waitFor(() => { if (F.saving.value?.phase !== "done") throw new Error(`still ${F.saving.value?.phase}`); }, { timeout: ms, interval: 10 }); return F.saving.value?.items ?? []; };
const states = () => F.saving.value?.items.map((i) => i.state);

beforeEach(() => {
  for (const k of Object.keys(site)) delete site[k];
  docs = {}; presses = []; held = []; hold = false; most = running = 0; disk.clear();
  vi.clearAllMocks();
  L.downloads.value = []; L.toasts.value = [];
  O.orgPolicy.value = O.NO_POLICY;
  P.mode.value = "native";
  S.tabs.value = { tabs: [tab("a"), tab("b")] as never, groups: [], activeId: "a", rev: 0 };
  P.pages.value = { a: { wvId: "wv1", loading: false, loadCompletion: 1, engine: "system" } };
});
afterEach(async () => { F.stopSaving(); for (const f of held.splice(0)) f(); await vi.waitFor(() => { if (F.saving.value && F.saving.value.phase !== "done") throw new Error("x"); }).catch(() => {}); F.closeSaving(); vi.useRealTimers(); });

const factsList = (): PageFiles => ({ url: "https://uni.example/course", files: [file(0, "https://uni.example/fictional.pdf")], programs: [], unknown: [], more: 0, later: 0 });

it("does not ask a replacement document for the old list's file metadata", async () => {
  const earlier = source();
  P.pages.value = { a: { wvId: "wv1", loading: false, loadCompletion: 2, engine: "system" } };
  const show = vi.fn(), off = F.askFacts(earlier, factsList(), show);
  try {
    await Promise.resolve();
    expect(wv.eval).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  } finally { off(); }
});

it.each(["reload", "agent"] as const)("does not publish delayed metadata after its original page is retired (%s)", async (why) => {
  vi.useFakeTimers();
  let finish!: (value: unknown) => void;
  wv.eval.mockResolvedValueOnce(true).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const show = vi.fn(), off = F.askFacts(source(), factsList(), show);
  try {
    await vi.advanceTimersByTimeAsync(350);
    expect(wv.eval).toHaveBeenCalledTimes(2);
    if (why === "reload") P.pages.value = { a: { wvId: "wv1", loading: false, loadCompletion: 2, engine: "system" } };
    else S.tabs.value = { ...S.tabs.value, tabs: [tab("a", { agent: true }), tab("b")] as never };
    finish({ done: true, rows: [[0, 200, "application/pdf", "123", ""]] });
    await vi.advanceTimersByTimeAsync(0);
    expect(show).not.toHaveBeenCalled();
  } finally { off(); }
});

it("publishes current fictional metadata without a download", async () => {
  vi.useFakeTimers();
  wv.eval.mockResolvedValueOnce(true).mockResolvedValueOnce({ done: true, rows: [[0, 200, "application/pdf", "123", ""]] });
  const show = vi.fn(), off = F.askFacts(source(), factsList(), show);
  try {
    await vi.advanceTimersByTimeAsync(350);
    expect(show).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: 0, bytes: 123 })]);
    expect(wv.navigate).not.toHaveBeenCalled();
    expect(wv.create).not.toHaveBeenCalled();
  } finally { off(); }
});

it("saves files the site sends and files it would show, from a page of their own", async () => {
  site["https://uni.example/one.pdf"] = "shows";
  site["https://uni.example/two.pdf"] = "shows";
  expect(F.saveFiles(source(), [file(0, "https://uni.example/one.pdf"), file(1, "https://uni.example/two.pdf", { checked: true, asks: "Second.pdf" }), file(2, "https://cdn.example/photos.zip")])).toBe(true);
  const got = await finished();
  expect(got.map((i) => [i.state, i.savedAs])).toEqual([["saved", "one.pdf"], ["saved", "Second.pdf"], ["saved", "photos.zip"]]);
  // One page, unseen, in the tab's store and engine; the first file is opened there, the next one of that site is not.
  expect(wv.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url: "about:blank", visible: false, private: false, agent: false, engine: "system" }));
  expect(wv.navigate.mock.calls.map((c) => c[1])).toEqual(["https://uni.example/one.pdf", "https://cdn.example/photos.zip"]);
  expect(wv.navigate.mock.calls.every((c) => c[0] !== "wv1")).toBe(true);
  expect(wv.eval.mock.calls.every((c) => c[0] !== "wv1")).toBe(true);
  await vi.waitFor(() => expect(wv.close).toHaveBeenCalledTimes(1));
  // They are ordinary downloads of that tab, and none of them speaks for itself.
  expect(L.downloads.value.map((d) => [d.name, d.state, d.tabId, d.pageUrl])).toEqual([["photos.zip", "completed", "a", "https://uni.example/course"], ["Second.pdf", "completed", "a", "https://uni.example/course"], ["one.pdf", "completed", "a", "https://uni.example/course"]]);
  expect(L.toasts.value).toEqual([]);
});

it("does not save a sign-in page as a file, goes on after a failure, and tries what failed again", async () => {
  site["https://uni.example/in.pdf"] = "page"; site["https://cdn.example/bad.zip"] = "breaks";
  F.saveFiles(source(), [file(0, "https://uni.example/in.pdf"), file(1, "https://cdn.example/bad.zip"), file(2, "https://cdn.example/good.zip")]);
  let got = await finished();
  expect(got.map((i) => [i.state, i.why])).toEqual([["failed", "page"], ["failed", "failed"], ["saved", undefined]]);
  expect(disk).toEqual(new Set(["/dl/good.zip"]));
  site["https://uni.example/in.pdf"] = "shows"; site["https://cdn.example/bad.zip"] = "sends";
  F.saveAgain("failed");
  expect(states()).toEqual(["waiting", "waiting", "saved"].map((s, i) => (i === 0 ? expect.stringMatching(/waiting|starting/) : s)));
  got = await finished();
  expect(got.map((i) => i.state)).toEqual(["saved", "saved", "saved"]);
  expect([...disk].sort()).toEqual(["/dl/bad.zip", "/dl/good.zip", "/dl/in.pdf"]);
  // The row that failed made room for the one that did not.
  expect(L.downloads.value.map((d) => d.state)).toEqual(["completed", "completed", "completed"]);
});

it("still gets a file the engine drops when it is opened, from the smallest document of its site", async () => {
  site["https://cdn.example/a.xlsx"] = site["https://cdn.example/b.xlsx"] = "drops"; site["https://cdn.example/robots.txt"] = "page";
  F.saveFiles(source(), [file(0, "https://cdn.example/a.xlsx"), file(1, "https://cdn.example/b.xlsx")]);
  expect((await finished()).map((i) => i.savedAs)).toEqual(["a.xlsx", "b.xlsx"]);
  // Once there, the next one needs no opening.
  expect(wv.navigate.mock.calls.map((c) => c[1])).toEqual(["https://cdn.example/a.xlsx", "https://cdn.example/robots.txt"]);
});

it("keeps files of one name apart", async () => {
  F.saveFiles(source(), [file(0, "https://cdn.example/a/notes.pdf"), file(1, "https://cdn.example/b/notes.pdf")]);
  expect((await finished()).map((i) => i.savedAs)).toEqual(["notes.pdf", "notes (1).pdf"]);
});

it("has three under way at most, and Stop starts no more", async () => {
  hold = true;
  F.saveFiles(source(), Array.from({ length: 6 }, (_, i) => file(i, `https://cdn.example/${i}.zip`)));
  await vi.waitFor(() => expect(held).toHaveLength(3), { timeout: 4000 });
  await new Promise((r) => setTimeout(r, 400));
  expect(held).toHaveLength(3);
  // A second set waits for the first to end.
  expect(F.saveFiles(source(), [file(9, "https://cdn.example/9.zip")])).toBe(false);
  F.stopSaving();
  expect(F.saving.value?.phase).toBe("stopping");
  // The built-in engine cannot take back what has started, so it is not asked to.
  expect(wv.cancelDownload).not.toHaveBeenCalled();
  for (const f of held.splice(0)) f();
  expect((await finished()).map((i) => i.state)).toEqual(["saved", "saved", "saved", "stopped", "stopped", "stopped"]);
  hold = false;
  F.saveAgain("stopped");
  expect((await finished()).every((i) => i.state === "saved")).toBe(true);
  expect(most).toBe(3);
});

it("waits for a file that was asked for before Stop, so it is not saved twice", async () => {
  hold = true;
  site["https://cdn.example/a.pdf"] = "shows";
  F.saveFiles(source(), [file(0, "https://cdn.example/a.pdf"), file(1, "https://cdn.example/b.pdf")]);
  // The press is on its way to a site that takes its time.
  const late = vi.fn(wv.eval.getMockImplementation());
  const asked: (() => void)[] = [];
  wv.eval.mockImplementation(async (id: string, s: string) => { if (!s.includes("'download',")) return late(id, s); asked.push(() => { void late(id, s); }); return true; });
  await vi.waitFor(() => expect(asked).toHaveLength(1), { timeout: 3000 });
  F.stopSaving();
  await new Promise((r) => setTimeout(r, 50));
  expect(F.saving.value?.phase).toBe("stopping");
  for (const f of asked) f();
  for (const f of held.splice(0)) f();
  await vi.waitFor(() => { for (const f of held.splice(0)) f(); expect(F.saving.value?.phase).toBe("done"); }, { timeout: 3000 });
  expect(states()).toEqual(["saved", "stopped"]);
  wv.eval.mockImplementation(late);
});

it("gives a site that never answers its time, then goes on", async () => {
  vi.useFakeTimers();
  site["https://cdn.example/dead.pdf"] = "silent";
  F.saveFiles(source(), [file(0, "https://cdn.example/dead.pdf"), file(1, "https://cdn.example/ok.zip")]);
  await vi.advanceTimersByTimeAsync(40_000);
  expect(states()).toEqual(["starting", "waiting"]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(F.saving.value).toMatchObject({ phase: "done" });
  expect(F.saving.value?.items.map((i) => [i.state, i.why])).toEqual([["failed", "answer"], ["saved", undefined]]);
});

it("asks a private tab's own page, never a page outside it, and forgets the names when the tab closes", async () => {
  S.tabs.value = { ...S.tabs.value, tabs: [tab("a", { private: true }), tab("b")] as never };
  // A private tab's downloads reach the list through its own page.
  const private_ = (e: WebviewEvent) => { if (e.id === "wv1" && e.event === "download") L.noteDownload(e as never, { private: true, tabId: "a", wvId: "wv1" }); };
  listeners.add(private_);
  F.saveFiles(source(), [file(0, "https://uni.example/one.pdf"), file(1, "https://uni.example/p.pdf", { trouble: "page" })]);
  const got = await finished();
  listeners.delete(private_);
  expect(got.map((i) => [i.state, i.why])).toEqual([["saved", undefined], ["failed", "page"]]);
  expect(wv.create).not.toHaveBeenCalled();
  expect(wv.navigate).not.toHaveBeenCalled();
  expect(presses).toEqual([{ id: "wv1", url: "https://uni.example/one.pdf", name: "" }]);
  expect(wv.eval.mock.calls[0]?.[1]).toContain("createElement('iframe')");
  expect(L.downloads.value[0]).toMatchObject({ private: true, batch: true });
  S.tabs.value = { ...S.tabs.value, tabs: [tab("b")] as never };
  expect(F.saving.value).toBeNull();
});

it("stops asking a private page that moved on", async () => {
  S.tabs.value = { ...S.tabs.value, tabs: [tab("a", { private: true })] as never };
  const s = source();
  F.saveFiles(s, [file(0, "https://uni.example/one.pdf")]);
  P.pages.value = { a: { wvId: "wv1", loading: false, loadCompletion: 2 } };
  expect((await finished())[0]).toMatchObject({ state: "failed", why: "gone" });
});

it("asks for nothing the organisation blocks, and says when a file turns out to be a program", async () => {
  O.orgPolicy.value = { ...O.NO_POLICY, org: "Acme", blockedDomains: ["bad.example"] } as never;
  F.saveFiles(source(), [file(0, "https://files.bad.example/a.pdf"), file(1, "https://cdn.example/b.pdf", { asks: "b.exe" })]);
  site["https://cdn.example/b.pdf"] = "shows";
  const got = await finished();
  expect(got.map((i) => [i.state, i.why, i.savedAs])).toEqual([["failed", "blocked", undefined], ["saved", undefined, "b.exe"]]);
  expect(F.oddOnes(got)).toEqual(["b.exe"]);
  expect(wv.navigate.mock.calls.map((c) => c[1])).toEqual(["https://cdn.example/b.pdf"]);
});

it("is offered for a page that can be read in an engine that takes files, never on an agent's tab or where downloads are not allowed", () => {
  const page = { wvId: "wv1", loading: false }, engine = { id: "system", features: {} } as never;
  expect(F.canTakeFiles(tab("a"), page, engine)).toBe(true);
  expect(F.canTakeFiles(tab("a", { agent: true }), page, engine)).toBe(false);
  expect(F.canTakeFiles({ url: "mini://newtab", agent: false }, page, engine)).toBe(false);
  expect(F.canTakeFiles(tab("a"), page, { id: "x", features: { page: { download: false } } } as never)).toBe(false);
  O.orgPolicy.value = { ...O.NO_POLICY, downloads: "block" };
  expect(F.canTakeFiles(tab("a"), page, engine)).toBe(false);
  O.orgPolicy.value = O.NO_POLICY; P.mode.value = "iframe";
  expect(F.canTakeFiles(tab("a"), page, engine)).toBe(false);
  // Nor does saving begin on an agent's tab.
  S.tabs.value = { ...S.tabs.value, tabs: [tab("a", { agent: true })] as never };
  expect(F.saveFiles(source(), [file(0, "https://uni.example/one.pdf")])).toBe(false);
});

it("keeps nothing about the set in the saved Downloads list", async () => {
  F.saveFiles(source(), [file(0, "https://cdn.example/a.zip")]);
  await finished();
  await vi.waitFor(() => expect(kvSet.mock.calls.some((c) => c[0] === "browser.downloads")).toBe(true), { timeout: 4000 });
  const rows = kvSet.mock.calls.filter((c) => c[0] === "browser.downloads").at(-1)?.[1] as object[];
  expect(Object.keys(rows[0] ?? {})).not.toContain("batch");
  expect(Object.keys(rows[0] ?? {})).not.toContain("pageUrl");
});
