// @vitest-environment happy-dom
// The dialog of "Write up as a note" (WriteUpDialog.tsx): leaving a part out and moving one change what is made, the keyboard stays on the row
// that moved, a new note is made with the way back, and Notes' sheet reads what it is opened with.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ call: vi.fn(), openView: vi.fn(), apps: [] as unknown }));
vi.mock("@mini/sdk", async (actual) => ({ ...(await actual<typeof import("@mini/sdk")>()), mini: { call: mocks.call } }));
import { parseIntentBack } from "@mini/sdk";
import { parseCapture } from "../../notes/src/capture/capture";
import { useWriteUp, type WriteSource } from "../src/WriteUpDialog";
import type { WritePart } from "../src/writeUp";

const part = (id: string, title: string | null, words: string): WritePart => ({ id, title, blocks: [{ kind: "list", rows: [{ text: words, depth: 0 }] }], arrows: [], count: 1 });
const SOURCE: WriteSource = {
  draft: { title: "Harbours", parts: [part("loose", null, "first"), { ...part("a:1", "Walls", "quay"), arrows: [{ text: "quay → tide", other: "a:2" }] }, part("a:2", "Tides", "tide")], origins: [], wordless: 2 },
  board: "My space", back: { go: "a:1", board: "canvas.copy.x" },
};
const host = document.createElement("div");
document.body.append(host);
let team = false;
function Board({ source }: { source: WriteSource }) {
  const w = useWriteUp({ request: async () => mocks.apps, openView: mocks.openView, team: () => team, workspace: () => "ws_1", explain: (e) => (e as Error).message });
  return <><button type="button" id="open" onClick={() => w.open(source)}>open</button>{w.node}</>;
}
const tick = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === name); if (!b) throw new Error(`no ${name}`); return b; };
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await tick(); };
const open = async (source = SOURCE) => { await act(async () => { render(<Board source={source} />, host); }); const b = host.querySelector<HTMLElement>("#open"); if (b) await press(b); };
const made = () => String((mocks.call.mock.calls.at(-1)?.[1] as { text?: string } | undefined)?.text);

beforeEach(() => { team = false; mocks.apps = [{ id: "dev.mini.notes" }]; mocks.call.mockReset().mockResolvedValue({ id: "n_1" }); mocks.openView.mockReset(); });
afterEach(() => { act(() => { render(null, host); }); });

describe("the dialog", () => {
  it("makes the note as it stands, with the way back to the board, and opens it", async () => {
    await open();
    expect(dialog()?.textContent).toContain("2 shapes have no words, so they are left out.");
    await press(button("Make the note"));
    expect(mocks.call).toHaveBeenCalledWith("notes.create.v1", {
      text: "Harbours\n\n- first\n\n## Walls\n\n- quay\n\n- quay → tide\n\n## Tides\n\n- tide", app: "Canvas", sourceTitle: "My space",
      back: { view: "main", params: { go: "a:1", board: "canvas.copy.x" } }, expectedWorkspace: "ws_1",
    }, expect.anything());
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_1" } });
    expect(dialog()).toBeNull();
  });

  it("leaves out what is unticked, puts parts in another order, and keeps the keyboard on the row that moved", async () => {
    await open();
    await act(async () => { button("Move Walls down").focus(); });
    await press(button("Move Walls down"));
    // At the end there is no further down: the keyboard is on the way back up.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Move Walls up");
    expect(dialog()?.querySelector("[role=status]")?.textContent).toBe("Walls is now 3 of 3.");
    await press(dialog()?.querySelector<HTMLElement>('input[type="checkbox"]') as HTMLElement);
    expect(dialog()?.querySelector(".write-up-preview")?.textContent).not.toContain("first");
    await press(button("Make the note"));
    expect(made()).toBe("Harbours\n\n## Tides\n\n- tide\n\n## Walls\n\n- quay\n\n- quay → tide");
  });

  it("makes nothing of nothing, and has no list for a single part", async () => {
    await open();
    for (const box of dialog()?.querySelectorAll<HTMLElement>('input[type="checkbox"]') ?? []) await press(box);
    expect(dialog()?.textContent).toContain("Nothing is ticked.");
    expect(button("Make the note").disabled && button("Add to a note…").disabled).toBe(true);
    await press(button("Cancel"));
    await open({ ...SOURCE, draft: { ...SOURCE.draft, parts: SOURCE.draft.parts.slice(0, 1) } });
    expect(dialog()?.querySelector("fieldset")).toBeNull();
  });

  it("stays open and says why when Notes is missing or refuses", async () => {
    mocks.apps = [];
    await open();
    await press(button("Make the note"));
    expect(dialog()?.textContent).toContain("Notes is not installed here.");
    expect(mocks.call).not.toHaveBeenCalled();
    mocks.apps = [{ id: "dev.mini.notes" }];
    mocks.call.mockRejectedValue(new Error("That is not allowed."));
    await press(button("Make the note"));
    expect(dialog()?.textContent).toContain("The note was not made: That is not allowed.");
    expect(mocks.openView).not.toHaveBeenCalled();
  });
});

describe("Notes' own sheet", () => {
  const sent = () => mocks.openView.mock.calls.at(-1)?.[0] as { app: string; view: string; params: unknown };
  it("takes it to a note the person picks there, one heading deeper and named, with the way back", async () => {
    await open();
    await press(button("Add to a note…"));
    expect(sent()).toMatchObject({ app: "dev.mini.notes", view: "capture" });
    expect(parseCapture(sent().params, parseIntentBack)).toMatchObject({
      title: "Harbours", pageText: "## Harbours\n\n- first\n\n### Walls\n\n- quay\n\n- quay → tide\n\n### Tides\n\n- tide", fromApp: "dev.mini.canvas", into: "existing",
      back: { view: "main", params: { go: "a:1", board: "canvas.copy.x" } },
    });
    expect(mocks.call).not.toHaveBeenCalled();
  });
  it("is where a team's note goes on, since only it asks whose the note is", async () => {
    team = true;
    await open();
    await press(button("Continue in Notes"));
    const read = parseCapture(sent().params, parseIntentBack);
    expect(read?.into).toBeUndefined();
    expect(read?.pageText.startsWith("- first")).toBe(true);
    expect(mocks.call).not.toHaveBeenCalled();
  });
});
