// @vitest-environment happy-dom
// "Actions it may use" in the editor: what is ticked stands first, a search finds the rest, and a tick does not move its own row.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ActionPick } from "../src/ui/ActionPick";

const ACTIONS = Array.from({ length: 14 }, (_, i) => ({ id: `notes.a${i}.v1`, title: `Action ${i}`, appId: "dev.mini.notes", appName: "Notes", sideEffect: "none" as const }));
const BY_APP = [["dev.mini.notes", ACTIONS]] as const;
let root: HTMLElement;
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const show = async (picked: string[], onToggle = vi.fn()) => {
  if (!root?.isConnected) { root = document.createElement("div"); document.body.append(root); }
  await act(() => render(<ActionPick byApp={BY_APP} picked={picked} on={(id) => picked.includes(id)} effect={() => "Reads only"} onToggle={onToggle} patterns={[]} />, root));
  return onToggle;
};
const rows = () => [...root.querySelectorAll<HTMLElement>(".rc-checks [title]")].map((r) => r.title);
const search = async (v: string) => { const i = root.querySelector<HTMLInputElement>('input[type="text"], input[aria-label="Search actions"]'); if (!i) throw new Error("No search"); await act(() => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };

it("shows what is ticked first, and a row just ticked stays where it is until the search is over", async () => {
  const toggle = await show(["notes.a9.v1"]);
  expect(rows().slice(0, 2)).toEqual(["notes.a9.v1", "notes.a0.v1"]);
  await search("action 12");
  expect(rows()).toEqual(["notes.a12.v1"]);
  await act(() => { root.querySelector<HTMLInputElement>('.rc-checks input[type="checkbox"]')?.click(); });
  expect(toggle).toHaveBeenCalledWith("notes.a12.v1", true);
  await show(["notes.a9.v1", "notes.a12.v1"]);
  expect(rows()).toEqual(["notes.a12.v1"]);
  await search("");
  expect(rows().slice(0, 2)).toEqual(["notes.a9.v1", "notes.a12.v1"]);
});

it("says when nothing fits", async () => {
  await show([]);
  await search("zebra");
  expect(rows()).toEqual([]);
  expect(root.querySelector('[role="status"]')?.textContent).toContain("No action fits “zebra”");
});
