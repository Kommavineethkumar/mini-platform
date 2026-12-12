// @vitest-environment happy-dom
// The bar knows the pane, filled in from the pane (CONTRACT § 5): when the bar asks through `mini.bar.onFill`, Notes answers
// with the note open in this pane, by title, for its own one-note actions only. Nothing is read, written or stored.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

vi.mock("@mini/sdk", () => ({ mini: {} }));
const { notesFill, useBarFill } = await import("../src/barFill");
type Ask = { action: string; fields: readonly string[] };

describe("notesFill", () => {
  const open = { id: "n_1", title: "Standup · Q3" };
  it("fills the id with the open note for Update and History", () => {
    for (const action of ["notes.update.v1", "notes.revisions.list.v1", "notes.revisions.restore.v1"]) {
      expect(notesFill({ action, fields: ["id", "text"] }, open)).toEqual({ id: { value: "n_1", label: "“Standup · Q3”, the note open in this pane" } });
    }
    expect(notesFill({ action: "notes.update.v1", fields: ["id"] }, { id: "n_2", title: "  " })?.id.label).toBe("“Untitled”, the note open in this pane");
  });
  it("fills nothing for a delete, another action, no id field or no open note", () => {
    expect(notesFill({ action: "notes.delete.v1", fields: ["id"] }, open)).toBeNull();
    expect(notesFill({ action: "notes.create.v1", fields: ["text"] }, open)).toBeNull();
    expect(notesFill({ action: "notes.update.v1", fields: ["text"] }, open)).toBeNull();
    expect(notesFill({ action: "notes.update.v1", fields: ["id"] }, undefined)).toBeNull();
  });
});

describe("useBarFill", () => {
  let root: HTMLElement | null = null;
  afterEach(() => { if (root) { act(() => render(null, root as HTMLElement)); root.remove(); root = null; } });
  it("answers with the note open when the bar asks, and stops when it goes", () => {
    let handler: ((req: Ask) => unknown) | null = null;
    const off = vi.fn();
    const bar = { onFill: (h: (req: Ask) => unknown) => { handler = h; return off; } };
    function Probe({ open }: { open?: { id: string; title: string } }) { useBarFill(open, bar as never); return null; }
    root = document.createElement("div"); document.body.appendChild(root);
    act(() => render(<Probe open={{ id: "n_1", title: "Ring buffers" }} />, root as HTMLElement));
    const ask = (): unknown => (handler as unknown as (req: Ask) => unknown)({ action: "notes.update.v1", fields: ["id"] });
    expect(ask()).toEqual({ id: { value: "n_1", label: "“Ring buffers”, the note open in this pane" } });
    act(() => render(<Probe />, root as HTMLElement));
    expect(ask()).toBeNull();
    act(() => render(null, root as HTMLElement));
    expect(off).toHaveBeenCalledTimes(1);
  });
});
