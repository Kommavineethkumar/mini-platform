// @vitest-environment happy-dom
// A plain table in a pane of 440 px keeps the name, the state and the one button; what the other columns said is under the name.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { FitColumn } from "./fitTable";

const world = vi.hoisted(() => ({ width: 440 }));
vi.mock("./kitx", async (orig) => ({ ...(await orig<typeof import("./kitx")>()), useWidth: () => [() => {}, world.width] }));
const { FitTable } = await import("./fitTable");
const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); world.width = 440; });

interface Row { key: string; name: string; state: string; team: string; note?: string; spent: number }
const rows: Row[] = [{ key: "a", name: "Alpha", state: "Ready", team: "Design", spent: 0 }, { key: "b", name: "Beta", state: "Paused", team: "", note: "Wait for May", spent: 12 }];
const pressed = vi.fn();
const columns: FitColumn<Row>[] = [
  { key: "n", title: "Name", render: (r) => <b>{r.name}</b> }, { key: "s", title: "State", narrow: "keep", render: (r) => r.state }, { key: "t", title: "Team", narrow: "bare", render: (r) => r.team },
  { key: "sp", title: "Spent", render: (r) => r.spent }, { key: "no", title: "Note", blank: (r) => !r.note, render: (r) => r.note ?? "—" },
  { key: "a", title: <span class="sr-only">Actions</span>, narrow: "keep", render: (r) => <button type="button" onClick={() => pressed(r.key)}>Open</button> },
];
const show = () => act(async () => { render(<FitTable label="Runs" columns={columns} rows={rows} />, root); });
const heads = () => [...root.querySelectorAll('table[aria-label="Runs"] th')].map((h) => h.textContent);
const under = (row: number) => [...(root.querySelectorAll("tbody tr")[row]?.querySelectorAll("dl > div") ?? [])].map((d) => [d.querySelector("dt")?.textContent, d.querySelector("dd")?.textContent]);

it("keeps the name, the state and the button, and puts the rest under the name with its titles", async () => {
  await show();
  expect(heads()).toEqual(["Name", "State", "Actions"]);
  // A zero is said; a dash and an empty value take no line.
  expect(under(0)).toEqual([["Team", "Design"], ["Spent", "0"]]);
  expect(under(1)).toEqual([["Spent", "12"], ["Note", "Wait for May"]]);
  root.querySelectorAll<HTMLButtonElement>("tbody button")[1]?.click();
  expect(pressed).toHaveBeenCalledExactlyOnceWith("b");
});

it("keeps every column where there is room, and before the pane is measured", async () => {
  for (const width of [600, 1000, 0]) {
    world.width = width;
    await show();
    expect(heads(), String(width)).toEqual(["Name", "State", "Team", "Spent", "Note", "Actions"]);
    expect(root.querySelector("dl"), String(width)).toBeNull();
    render(null, root);
  }
});
