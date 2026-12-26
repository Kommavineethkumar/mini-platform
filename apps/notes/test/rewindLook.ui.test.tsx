// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useLayoutEffect } from "preact/hooks";
import { RewindLookPanel } from "../src/RewindLookPanel";
import type { RewindLook } from "../src/rewindLook";

type NoteRec = { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number };
const NOTE: NoteRec = { id: "n_1", text: "Plan\nnew line\nend", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const OTHER: NoteRec = { id: "n_2", text: "Other", title: "Other", pinned: false, createdAt: 1, updatedAt: 1 };
const REVS = [{ id: "r_a", text: "Plan\nold line\nend", at: 2_000, savedAt: 2_500, title: "Plan", words: 4 }];
const LOOK = { kind: "text", revisionId: "r_a", expectedUpdatedAt: 3_000, step: "Edit note", turn: 2 };

const sdk = vi.hoisted(() => ({
  params: {} as Record<string, unknown>,
  command: undefined as undefined | ((e: { name: string; args: unknown }) => void),
}));
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async (): Promise<NoteRec[]> => []),
  search: vi.fn(async () => []),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  revisions: vi.fn(async (_id: string): Promise<typeof REVS> => []),
  restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {},
    view: { get params() { return sdk.params; }, slot: "pane" },
    on: (name: string, fn: (e: { name: string; args: unknown }) => void) => { if (name === "command") sdk.command = fn; return () => {}; },
    handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); sdk.params = {}; });
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const panel = () => host.querySelector<HTMLElement>("[data-testid='rewind-look']");
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);

describe("Notes draws Replay's take-back over the note", () => {
  it("opens the note and draws what would go and come back, changing nothing", async () => {
    apiMocks.list.mockResolvedValue([NOTE, OTHER]);
    apiMocks.revisions.mockResolvedValue(REVS);
    sdk.params = { noteId: "n_1", rewindLook: LOOK };
    await act(async () => { render(<App />, host); });
    await tick();
    await vi.waitFor(() => expect(panel()?.querySelector(".rewind-look-rows")).not.toBeNull());
    expect(panel()?.textContent).toContain("If Replay takes back “Edit note” in turn 2");
    expect(panel()?.textContent).toContain("1 line would go, 1 line would come back.");
    const gone = [...(panel()?.querySelectorAll(".rewind-look-gone") ?? [])].map((r) => r.querySelector(".rewind-look-text")?.textContent);
    const back = [...(panel()?.querySelectorAll(".rewind-look-back") ?? [])].map((r) => r.querySelector(".rewind-look-text")?.textContent);
    expect(gone).toEqual(["new line"]);
    expect(back).toEqual(["old line"]);
    expect(panel()?.querySelector(".rewind-look-back")?.textContent).toContain("Comes back");
    expect(host.querySelector<HTMLTextAreaElement>("textarea[aria-label='Note text']")?.value).toBe(NOTE.text);
    expect(apiMocks.restoreRevision).not.toHaveBeenCalled();
    expect(apiMocks.update).not.toHaveBeenCalled();

    await act(async () => { button("Hide")?.click(); });
    expect(panel()).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>("textarea[aria-label='Note text']")?.value).toBe(NOTE.text);
  });

  it("clears the previous drawing in the first commit for another turn of the same note", async () => {
    const snapshots: { title: string | null | undefined; back: string | null | undefined; status: string | null | undefined }[] = [];
    let release!: (rows: typeof REVS) => void;
    const nextRead = new Promise<typeof REVS>((resolve) => { release = resolve; });
    const nextRows = [{ id: "r_b", text: "Plan\nother earlier line\nend", at: 2_100, savedAt: 2_600, title: "Plan", words: 5 }];
    const loadVersions = vi.fn(async (_id: string) => REVS).mockResolvedValueOnce(REVS).mockReturnValueOnce(nextRead);
    const onHide = vi.fn();
    function Draw({ look }: { look: RewindLook }) {
      useLayoutEffect(() => { snapshots.push({
        title: panel()?.querySelector(".rewind-look-title")?.textContent,
        back: panel()?.querySelector(".rewind-look-back .rewind-look-text")?.textContent,
        status: panel()?.querySelector('[role="status"]')?.textContent,
      }); }, [look]);
      return <RewindLookPanel look={look} note={{ ...NOTE, saved: true }} loadVersions={loadVersions} onHide={onHide} />;
    }
    await act(async () => { render(<Draw look={{ ...LOOK, kind: "text", noteId: NOTE.id }} />, host); });
    await vi.waitFor(() => expect(panel()?.querySelector(".rewind-look-back .rewind-look-text")?.textContent).toBe("old line"));
    try {
      await act(async () => { render(<Draw look={{ ...LOOK, kind: "text", noteId: NOTE.id, revisionId: "r_b", step: "Revise note", turn: 3 }} />, host); });
      expect(loadVersions).toHaveBeenCalledTimes(2);
      expect(snapshots.at(-1)).toEqual({
        title: "If Replay takes back “Revise note” in turn 3",
        back: undefined,
        status: "Reading the version it would put back…",
      });
      expect(panel()?.querySelector(".rewind-look-rows")).toBeNull();
    } finally {
      await act(async () => { release(nextRows); await nextRead; });
      await tick();
    }
    expect(panel()?.textContent).toContain("If Replay takes back “Revise note” in turn 3");
    expect(panel()?.querySelector(".rewind-look-back .rewind-look-text")?.textContent).toBe("other earlier line");
    await act(async () => { render(<Draw look={{ ...LOOK, kind: "text", noteId: NOTE.id, revisionId: "r_b", step: "Same version", turn: 4 }} />, host); });
    expect(snapshots.at(-1)?.title).toBe("If Replay takes back “Same version” in turn 4");
    expect(snapshots.at(-1)?.back).toBe("other earlier line");
    expect(loadVersions).toHaveBeenCalledTimes(2);
    expect(onHide).not.toHaveBeenCalled();
    expect(apiMocks.restoreRevision).not.toHaveBeenCalled();
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it.each(["comparison", "outside", "parked"] as const)("keeps the keyboard in the same Replay preview only when its retiring drawing owned focus: %s", async (owner) => {
    const loadVersions = vi.fn(async (_id: string) => REVS);
    const onHide = vi.fn();
    const outside = document.body.appendChild(document.createElement("button"));
    outside.textContent = "Other control";
    const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const oldFrameHidden = document.documentElement.getAttribute("data-frame-hidden");
    const look = { ...LOOK, kind: "text" as const, noteId: NOTE.id };
    const draw = (updatedAt: number) => act(async () => {
      render(<RewindLookPanel look={look} note={{ text: NOTE.text, updatedAt, saved: true }} loadVersions={loadVersions} onHide={onHide} />, host);
    });
    try {
      await draw(NOTE.updatedAt);
      await vi.waitFor(() => expect(panel()?.querySelector(".rewind-look-back .rewind-look-text")?.textContent).toBe("old line"));
      const rows = panel()?.querySelector<HTMLElement>(".rewind-look-rows");
      const hide = button("Hide");
      if (!rows || !hide) throw new Error("Replay comparison or Hide missing");
      expect(rows.tabIndex).toBe(0);
      const start = owner === "outside" ? outside : rows;
      start.focus();
      expect(document.activeElement).toBe(start);
      if (owner === "parked") document.documentElement.setAttribute("data-frame-hidden", "");
      await draw(9000);
      expect(panel()?.textContent).toContain("This note changed since that step");
      expect(rows.isConnected).toBe(false);
      expect(button("Hide")).toBe(hide);
      if (owner === "comparison") expect(document.activeElement).toBe(hide);
      else if (owner === "outside") expect(document.activeElement).toBe(outside);
      else expect(document.activeElement).not.toBe(hide);
      expect(loadVersions).toHaveBeenCalledExactlyOnceWith(NOTE.id);
      expect(onHide).not.toHaveBeenCalled();
    } finally {
      if (oldFrameHidden === null) document.documentElement.removeAttribute("data-frame-hidden");
      else document.documentElement.setAttribute("data-frame-hidden", oldFrameHidden);
      focused.mockRestore();
      outside.remove();
    }
  });

  it("says why nothing is drawn when the note changed since that step", async () => {
    apiMocks.list.mockResolvedValue([{ ...NOTE, updatedAt: 9_000 }]);
    apiMocks.revisions.mockResolvedValue(REVS);
    sdk.params = { noteId: "n_1", rewindLook: LOOK };
    await act(async () => { render(<App />, host); });
    await tick();
    await vi.waitFor(() => expect(panel()?.textContent).toContain("This note changed since that step"));
    expect(panel()?.querySelector(".rewind-look-rows")).toBeNull();
  });

  it("goes away when another note is opened, and a plain open draws nothing", async () => {
    apiMocks.list.mockResolvedValue([NOTE, OTHER]);
    apiMocks.revisions.mockResolvedValue(REVS);
    sdk.params = { noteId: "n_1", rewindLook: LOOK };
    await act(async () => { render(<App />, host); });
    await tick();
    await vi.waitFor(() => expect(panel()).not.toBeNull());
    await act(async () => { sdk.command?.({ name: "view.params", args: { noteId: "n_2" } }); });
    await tick();
    await vi.waitFor(() => expect(host.querySelector<HTMLTextAreaElement>("textarea[aria-label='Note text']")?.value).toBe("Other"));
    expect(panel()).toBeNull();
    await act(async () => { sdk.command?.({ name: "view.params", args: { noteId: "n_1" } }); });
    await tick();
    await vi.waitFor(() => expect(host.querySelector<HTMLTextAreaElement>("textarea[aria-label='Note text']")?.value).toBe(NOTE.text));
    expect(panel()).toBeNull();
  });

  it("draws a note the step made as going to Trash", async () => {
    apiMocks.list.mockResolvedValue([NOTE]);
    apiMocks.revisions.mockClear();
    sdk.params = { noteId: "n_1", rewindLook: { kind: "trash", expectedUpdatedAt: 3_000, step: "Create note", turn: 1 } };
    await act(async () => { render(<App />, host); });
    await tick();
    await vi.waitFor(() => expect(panel()?.textContent).toContain("move this whole note to Trash"));
    expect(apiMocks.revisions).not.toHaveBeenCalled();
    expect(apiMocks.remove).not.toHaveBeenCalled();
  });
});
