// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import type { Actions } from "../src/ui/Diagnostics";
import { filterGroups } from "../src/core/processes";
import { fakeDeps, snapshot } from "./fixtures";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));

async function mount() {
  const f = fakeDeps([snapshot({ t: 1000 }), snapshot({ t: 3000 })]);
  const live = new Live(f.deps);
  await live.start();
  const actions: Actions = { copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(async () => ({ freedBytes: 0, folders: 0, skippedRunning: [] })) };
  await act(() => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1.0.0" openDiagnostics={vi.fn()} />, host); });
  return live;
}
const typeIn = (inp: HTMLInputElement, v: string) => act(() => { inp.value = v; inp.dispatchEvent(new Event("input", { bubbles: true })); });
const groupRows = () => [...host.querySelectorAll<HTMLElement>("tr[data-group]")].map((r) => r.dataset.group);

describe("Processes filter", () => {
  it("keeps a part whose name matches whole, and only the matching processes of the others", () => {
    const g = snapshot({ t: 1 }).groups;
    const name = (x: (typeof g)[number]) => x.label;
    expect(filterGroups(g, "", name)).toBe(g);
    expect(filterGroups(g, "web pages", name).map((x) => [x.id, x.procs.length])).toEqual([["webview", 2]]);
    expect(filterGroups(g, "zsh", name).map((x) => [x.id, x.procs.length])).toEqual([["terminal", 1]]);
    expect(filterGroups(g, "nothing like it", name)).toEqual([]);
  });

  it("'/' opens Technical details and focuses the filter; typing narrows the table; no match offers Show all", async () => {
    await mount();
    const details = host.querySelector("details.sm-disc") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true })); });
    await act(() => {});
    const inp = host.querySelector('input[aria-label="Filter processes"]') as HTMLInputElement;
    expect(details.open).toBe(true);
    expect(document.activeElement).toBe(inp);
    await typeIn(inp, "chrome");
    expect(groupRows()).toEqual(["engine:dev.mini.engine.chromium"]);
    await typeIn(inp, "zzz");
    expect(groupRows()).toEqual([]);
    const all = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Show all processes"))!;
    await act(() => { all.click(); });
    expect(groupRows().length).toBe(snapshot({ t: 1 }).groups.length);
  });
});

describe("Processes sort chips", () => {
  it("orders parts by Memory, Name or Processor, and back to Mini's order on a second press", async () => {
    await mount();
    const chip = (t: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t)!;
    const before = groupRows();
    await act(() => { chip("Memory").click(); });
    expect(chip("Memory").getAttribute("aria-pressed")).toBe("true");
    expect(groupRows()[0]).toBe("engine:dev.mini.engine.chromium");
    await act(() => { chip("Name").click(); });
    expect(groupRows()[0]).toBe("engine:dev.mini.engine.chromium"); // "Browser engine" comes first A to Z
    await act(() => { chip("Processor").click(); });
    expect(groupRows()[0]).toBe("webview");
    await act(() => { chip("Processor").click(); });
    expect(groupRows()).toEqual(before);
  });
});
