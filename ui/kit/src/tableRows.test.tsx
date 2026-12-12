// @vitest-environment happy-dom
// A table row answers a press only when it does something: the kit Table marks its rows `data-clickable` when it is given onRowClick,
// and the press rule in tokens.css is scoped to that mark (rowStates.test.ts reads the rule).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Table } from "./index";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const columns = [{ key: "n", title: "Name", render: (r: { n: string }) => r.n }];
const rows = [{ n: "a" }, { n: "b" }];

describe("Table rows", () => {
  it("are marked data-clickable only when onRowClick is passed", () => {
    act(() => { render(<Table columns={columns} rows={rows} />, root); });
    expect(root.querySelectorAll("tbody tr").length).toBe(2);
    expect(root.querySelectorAll("tbody tr[data-clickable]").length).toBe(0);
    act(() => { render(<Table columns={columns} rows={rows} onRowClick={vi.fn()} />, root); });
    expect(root.querySelectorAll("tbody tr[data-clickable]").length).toBe(2);
  });
});
