// @vitest-environment happy-dom
// What Stain kept, round one hundred and ten (round one hundred and seven's gap): an Open follows what changed since the Agent
// put a value into a note or file. A file the person renamed in Files since (heard as `files.moved` from a Files frame, or in
// the answer to the bar's `files.rename.v1`, kept only while Stain is on) is shown and opened at its new path; a note Notes
// lists in its Trash reads "is in Trash", and a press says so in the status line instead of opening. With the lab off nothing
// is kept, asked or shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { markReady, registerFrame } from "../../frame/bridge";
import { FILES_APP } from "../../frame/kinMoves";
import { noteStainBarRename, resetStainRenamesForTest, wireStainRenames } from "../../frame/stainRenames";
import { AGENT_APP } from "../../state/labs";
import { closeStainKept } from "../../state/stainKeptAsk";
import {
  STAIN_MOVES_KEY, STAIN_MOVES_KEEP_MS, STAIN_MOVES_MAX, followPath, followPlaces, keptStainMoves, noteStainMove, readStainMoves, type StainMove,
} from "../../state/stainMoves";
import {
  NOTES_TRASH_ACTION, STAIN_PLACES_ACTION, markTrashed, notesInTrash, placeButton, placeLabel, placeTitle, placeTrashSaid, placeView, readStainPlaces, type StainPlace,
} from "../../state/stainPlaces";
import { contexts } from "../../state/store";
import { StainKeptOpener, StainKeptSheet } from "./StainKept";

const SITE = "harbourferries.example";
const VALUE = "Pay@HarbourFerries.example";
const NOW = Date.now();
const NOTE: StainPlace = { app: "notes", note: "n_ferry1", title: "Ferry refund" };
const BARE_NOTE: StainPlace = { app: "notes", note: "n_bare1" };
const FILE: StainPlace = { app: "editor", path: "docs/refund.md" };
const RENAMED: StainPlace = { app: "editor", path: "docs/refund-final.md", was: "docs/refund.md" };
const ENTRIES: StainKept[] = [{ id: "b2", kind: "address", display: VALUE, site: SITE, seenAt: NOW - 60_000, overflowed: false }];
const move = (from: string, to: string, ago = 1_000, workspace = "ws-a"): StainMove => ({ workspace, from, to, at: NOW - ago });
const store = (moves: StainMove[]) => localStorage.setItem(STAIN_MOVES_KEY, JSON.stringify({ v: 1, moves }));
const agentOn = (on: boolean) => vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { labsStain: on } : {}) as never);

let root: HTMLElement;
const regs: { unregister(): void }[] = [];
beforeEach(() => { localStorage.clear(); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => {
  act(() => { closeStainKept(); render(null, root); });
  root.remove();
  regs.splice(0).forEach((r) => { r.unregister(); });
  resetStainRenamesForTest();
  contexts.value = null;
  localStorage.clear();
  vi.restoreAllMocks();
});
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const said = () => document.querySelector("[data-stain-kept-said]")?.textContent;
const opens = () => [...document.querySelectorAll<HTMLButtonElement>("button.stain-open-place")];

describe("the renames kept for Stain", () => {
  it("reads them back defensively: only well-formed, unexpired renames, oldest first", () => {
    const raw = JSON.stringify({ v: 1, moves: [
      move("b.md", "c.md", 1_000), move("a.md", "b.md", 5_000),
      { workspace: "ws-a", from: "../x", to: "y.md", at: NOW }, { workspace: "ws-a", from: "x.md", to: "x.md", at: NOW },
      { workspace: "", from: "x.md", to: "y.md", at: NOW }, move("old.md", "new.md", STAIN_MOVES_KEEP_MS + 1),
      { workspace: "ws-a", from: "x.md", to: "y.md", at: NOW + 3_600_000 }, { workspace: "ws-a", from: "x.md", to: "y.md" }, "nope",
    ] });
    expect(readStainMoves(raw, NOW).map((m) => m.from)).toEqual(["a.md", "b.md"]);
    for (const bad of [null, "", "{", JSON.stringify({ v: 2, moves: [] }), JSON.stringify({ v: 1, moves: "x" })]) expect(readStainMoves(bad, NOW)).toEqual([]);
  });

  it("follows a file through every rename since, and anything inside a renamed folder, never a longer name", () => {
    const moves = [move("docs", "papers", 3_000), move("papers/refund.md", "papers/refund-final.md", 2_000), move("a.md", "b.md", 1_000)];
    expect(followPath("docs/refund.md", moves)).toBe("papers/refund-final.md");
    expect(followPath("docs/other.md", moves)).toBe("papers/other.md");
    expect(followPath("docsy/refund.md", moves)).toBe("docsy/refund.md");
    expect(followPath("docs/refund.md", [...moves].reverse())).toBe("papers/refund-final.md");
  });

  it("gives a renamed file its new path and what it was; notes and files not renamed stay; one file is shown once", () => {
    expect(followPlaces([NOTE, FILE], [move("docs/refund.md", "docs/refund-final.md")])).toEqual([NOTE, RENAMED]);
    expect(followPlaces([NOTE, FILE], [])).toEqual([NOTE, FILE]);
    expect(followPlaces([FILE, { app: "files", path: "docs/refund-final.md" }], [move("docs/refund.md", "docs/refund-final.md")])).toEqual([RENAMED]);
  });

  it("keeps a rename only while Stain is on, at most STAIN_MOVES_MAX per workspace; off removes what was kept", async () => {
    expect(await noteStainMove({ workspace: "ws-a", from: "a.md", to: "b.md" }, async () => true, () => NOW)).toBe(true);
    expect(keptStainMoves(NOW)).toEqual([{ workspace: "ws-a", from: "a.md", to: "b.md", at: NOW }]);
    expect(await noteStainMove({ workspace: "ws-a", from: "../a.md", to: "b.md" }, async () => true)).toBe(false);
    expect(await noteStainMove({ workspace: "", from: "a.md", to: "b.md" }, async () => true)).toBe(false);
    for (let i = 0; i < STAIN_MOVES_MAX + 3; i++) await noteStainMove({ workspace: "ws-b", from: `f${i}.md`, to: `g${i}.md` }, async () => true, () => NOW + i);
    const b = keptStainMoves(NOW + 1_000).filter((m) => m.workspace === "ws-b");
    expect(b).toHaveLength(STAIN_MOVES_MAX);
    expect(b[0]?.from).toBe("f3.md");
    expect(await noteStainMove({ workspace: "ws-a", from: "c.md", to: "d.md" }, async () => false)).toBe(false);
    expect(localStorage.getItem(STAIN_MOVES_KEY)).toBeNull();
    expect(await noteStainMove({ workspace: "ws-a", from: "c.md", to: "d.md" }, async () => { throw new Error("away"); })).toBe(false);
    expect(localStorage.getItem(STAIN_MOVES_KEY)).toBeNull();
  });
});

describe("hearing the person's renames", () => {
  const frame = (appId: string, itemId: string, workspace = "ws-a") => {
    const win = { postMessage: () => {} } as unknown as Window;
    const r = registerFrame({ itemId, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {}, context: { workspace } });
    regs.push(r);
    markReady(r.ctx);
    return (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  };

  it("keeps Files' own rename with the Files frame's workspace while Stain is on, whatever Kin says; never another app's", async () => {
    agentOn(true);
    wireStainRenames();
    frame(FILES_APP, "files-1")({ type: "files.moved", from: "docs/refund.md", to: "docs/refund-final.md" });
    frame("dev.mini.editor", "editor-1")({ type: "files.moved", from: "x.md", to: "y.md" });
    frame("dev.mini.agent", "agent-1", "ws-b")({ type: "files.moved", from: "p.md", to: "q.md" });
    await flush();
    expect(keptStainMoves().map(({ workspace, from, to }) => ({ workspace, from, to }))).toEqual([{ workspace: "ws-a", from: "docs/refund.md", to: "docs/refund-final.md" }]);
  });

  it("keeps the bar's run of Files' rename from its answer, and nothing else the bar ran", async () => {
    agentOn(true);
    wireStainRenames();
    expect(noteStainBarRename({ appId: FILES_APP, id: "files.rename.v1" }, { path: "b.md", from: "a.md" }, "ws-a")).toBe(true);
    expect(noteStainBarRename({ appId: FILES_APP, id: "files.write.v1" }, { path: "b.md", from: "a.md" }, "ws-a")).toBe(false);
    expect(noteStainBarRename({ appId: "dev.mini.other", id: "files.rename.v1" }, { path: "b.md", from: "a.md" }, "ws-a")).toBe(false);
    expect(noteStainBarRename({ appId: FILES_APP, id: "files.rename.v1" }, { path: "a.md", from: "a.md" }, "ws-a")).toBe(false);
    await flush();
    expect(keptStainMoves().map((m) => m.to)).toEqual(["b.md"]);
  });

  it("keeps nothing with Stain off", async () => {
    agentOn(false);
    wireStainRenames();
    frame(FILES_APP, "files-1")({ type: "files.moved", from: "a.md", to: "b.md" });
    noteStainBarRename({ appId: FILES_APP, id: "files.rename.v1" }, { path: "d.md", from: "c.md" }, "ws-a");
    await flush();
    expect(localStorage.getItem(STAIN_MOVES_KEY)).toBeNull();
  });
});

describe("the words of a renamed file and a note in Trash", () => {
  it("names a renamed file by its name now, says what it was, and opens its new path", () => {
    expect(placeButton(RENAMED)).toBe("Open refund-final.md");
    expect(placeLabel(RENAMED)).toBe("Open refund-final.md in Editor, at docs/refund-final.md, renamed from docs/refund.md");
    expect(placeTitle(RENAMED)).toBe("docs/refund-final.md (renamed from docs/refund.md)");
    expect(placeTitle(FILE)).toBe("docs/refund.md");
    expect(placeView(RENAMED)).toMatchObject({ appId: "dev.mini.editor", params: { path: "docs/refund-final.md" } });
  });

  it("says a note is in Trash, on the button and in the status line", () => {
    const [inTrash, bare] = markTrashed([NOTE, BARE_NOTE, FILE], new Set(["n_ferry1", "n_bare1"])) as [Extract<StainPlace, { app: "notes" }>, Extract<StainPlace, { app: "notes" }>];
    expect([placeButton(inTrash), placeLabel(inTrash), placeTitle(inTrash)]).toEqual(["Note “Ferry refund” is in Trash", "Note “Ferry refund” is in Trash in Notes", undefined]);
    expect(placeButton(bare)).toBe("Note is in Trash");
    expect(placeTrashSaid(inTrash)).toBe("The note “Ferry refund” is in Trash in Notes, so it was not opened. Restore it in Notes to open it.");
    expect(placeTrashSaid(bare)).toBe("The note is in Trash in Notes, so it was not opened. Restore it in Notes to open it.");
    expect(markTrashed([NOTE, FILE], new Set())).toEqual([NOTE, FILE]);
  });
});

describe("readStainPlaces follows what changed", () => {
  const asked = [{ value: VALUE, origin: SITE }];
  const answer = (spots: StainPlace[]) => ({ status: "ok" as const, output: { places: [{ ...asked[0], spots }] }, invocation: "i1" });

  it("asks Notes' own Trash list once, as the person, reads only its ids, and gives renamed files their new path", async () => {
    const invoke = vi.spyOn(api, "invoke")
      .mockResolvedValueOnce(answer([NOTE, BARE_NOTE, FILE]))
      .mockResolvedValueOnce({ status: "ok", output: { notes: [{ id: "n_ferry1", text: "kept nowhere" }, { id: "n_someone_else" }, { title: "no id" }] }, invocation: "i2" });
    const got = await readStainPlaces(asked, async () => true, { moves: () => [move("docs/refund.md", "docs/refund-final.md")] });
    expect([...got.values()][0]).toEqual([{ ...NOTE, trashed: true }, BARE_NOTE, RENAMED]);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenNthCalledWith(1, { action: STAIN_PLACES_ACTION, input: { values: asked } });
    expect(invoke).toHaveBeenNthCalledWith(2, { action: NOTES_TRASH_ACTION, input: { limit: 500 } });
  });

  it("opens as before when Notes cannot be asked, and asks Notes nothing for files only or with the lab off", async () => {
    const invoke = vi.spyOn(api, "invoke").mockResolvedValueOnce(answer([NOTE])).mockRejectedValueOnce(new Error("down"));
    expect([...(await readStainPlaces(asked, async () => true, { moves: () => [] })).values()][0]).toEqual([NOTE]);
    invoke.mockReset().mockResolvedValueOnce(answer([FILE]));
    expect([...(await readStainPlaces(asked, async () => true, { moves: () => [] })).values()][0]).toEqual([FILE]);
    expect(invoke).toHaveBeenCalledTimes(1);
    invoke.mockReset();
    const moves = vi.fn(() => [move("docs/refund.md", "x.md")]);
    expect((await readStainPlaces(asked, async () => false, { moves })).size).toBe(0);
    expect(invoke).not.toHaveBeenCalled();
    expect(moves).not.toHaveBeenCalled();
    expect(await notesInTrash([])).toEqual(new Set());
  });

  it("follows only the renames of the workspace in front", async () => {
    contexts.value = { local: [{ id: "ws-a", name: "Home" }], accounts: [], active: { workspace: "ws-a" } } as never;
    store([move("docs/refund.md", "docs/elsewhere.md", 3_000, "ws-b"), move("docs/refund.md", "docs/refund-final.md", 2_000)]);
    vi.spyOn(api, "invoke").mockResolvedValueOnce(answer([FILE]));
    expect([...(await readStainPlaces(asked, async () => true)).values()][0]).toEqual([RENAMED]);
  });
});

describe("the sheet", () => {
  const setup = (places: StainPlace[], open: (p: StainPlace) => boolean = () => true) => {
    vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
    const openPlace = vi.fn(open);
    const onClose = vi.fn();
    act(() => render(h(StainKeptSheet, { onClose, labOn: async () => true, places: async () => new Map([[`${VALUE}\n${SITE}`, places]]), openPlace }), root));
    return { openPlace, onClose };
  };

  it("a renamed file's Open names and opens it where it is now", async () => {
    const { openPlace, onClose } = setup([RENAMED]);
    await flush();
    const b = opens()[0];
    expect([b?.textContent, b?.getAttribute("aria-label"), b?.title]).toEqual([
      "Open refund-final.md", "Open refund-final.md in Editor, at docs/refund-final.md, renamed from docs/refund.md", "docs/refund-final.md (renamed from docs/refund.md)",
    ]);
    act(() => b?.click());
    expect(openPlace).toHaveBeenCalledWith(RENAMED);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a note in Trash is not opened: the status line says where it is, the sheet stays and the keyboard stays on the button", async () => {
    const invoke = vi.spyOn(api, "invoke");
    const { openPlace, onClose } = setup([{ ...NOTE, trashed: true }, FILE]);
    await flush();
    const trash = opens()[0];
    expect(trash?.textContent).toBe("Note “Ferry refund” is in Trash");
    trash?.focus();
    act(() => trash?.click());
    expect(openPlace).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(said()).toBe("The note “Ferry refund” is in Trash in Notes, so it was not opened. Restore it in Notes to open it.");
    expect(document.activeElement).toBe(trash);
    expect(invoke).not.toHaveBeenCalled();
    // The file beside it still opens.
    act(() => opens()[1]?.click());
    expect(openPlace).toHaveBeenCalledWith(FILE);
  });

  it("from Settings › Advanced › Labs with the lab on: a rename this window heard and a note in Trash, through the real reads", async () => {
    contexts.value = { local: [{ id: "ws-a", name: "Home" }], accounts: [], active: { workspace: "ws-a" } } as never;
    store([move("docs/refund.md", "docs/refund-final.md")]);
    vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
    agentOn(true);
    vi.spyOn(api, "invoke").mockImplementation(async (r) => (r.action === NOTES_TRASH_ACTION
      ? { status: "ok", output: { notes: [{ id: "n_ferry1" }] }, invocation: "i2" }
      : { status: "ok", output: { places: [{ value: VALUE, origin: SITE, spots: [NOTE, FILE] }] }, invocation: "i1" }));
    act(() => render(h(StainKeptOpener, {}), root));
    act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "See what Mini kept from web pages")?.click());
    await flush();
    expect(opens().map((b) => b.textContent)).toEqual(["Note “Ferry refund” is in Trash", "Open refund-final.md"]);
    act(() => opens()[0]?.click());
    expect(said()).toContain("is in Trash in Notes");
  });

  it("from Settings › Advanced › Labs with the lab off: nothing is asked, kept or shown", async () => {
    store([move("docs/refund.md", "docs/refund-final.md")]);
    vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
    agentOn(false);
    const invoke = vi.spyOn(api, "invoke");
    act(() => render(h(StainKeptOpener, {}), root));
    act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "See what Mini kept from web pages")?.click());
    await flush();
    expect(invoke).not.toHaveBeenCalled();
    expect(opens()).toEqual([]);
  });
});
