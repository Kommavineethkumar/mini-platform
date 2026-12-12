// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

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
