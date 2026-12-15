// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import type { Actions } from "../src/ui/Diagnostics";
import type { MetricsSnapshot } from "../src/core/types";
import { fakeDeps, settle, snapshot } from "./fixtures";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));

const q = (s: string) => host.querySelector(s) as HTMLElement | null;
const qa = (s: string) => [...host.querySelectorAll(s)] as HTMLElement[];
const button = (text: string) => qa("button").find((b) => b.textContent?.trim() === text) ?? null;
// The header's More menu renders in a portal on document.body.
const more = () => act(() => { (host.querySelector('button[aria-label="More"]') as HTMLElement).click(); });
const menuRows = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].map((b) => b.textContent ?? "");
const creature = (id: string) => qa(".pond .creature").find((b) => b.dataset.id === id) as HTMLElement;
const flush = () => act(async () => { await settle(); });

const heavyWeb = (t: number): MetricsSnapshot => {
  const s = snapshot({ t });
  return { ...s, groups: s.groups.map((g) => (g.id === "webview" ? { ...g, rssBytes: 1.4 * 1024 ** 3 } : g)) };
};

async function mount(pond: boolean, snaps = [snapshot({ t: 1000 }), snapshot({ t: 3000 }), snapshot({ t: 5000 })]) {
  const f = fakeDeps(snaps);
  const live = new Live(f.deps);
  await live.start();
  await f.fire(2000); await f.fire(2000);
  const actions: Actions = { copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(async () => ({ freedBytes: 0, folders: 0, skippedRunning: [] })) };
  await act(() => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1.0.0" openDiagnostics={() => {}} pond={pond} />, host); });
  await flush();
  return { live, actions, f };
}

describe("System Monitor as a pond (Labs)", () => {
  it("is not there while the lab is off: the page is the usual numbers", async () => {
    await mount(false);
    expect(q("[role=tablist]")).toBeNull();
    expect(q(".pond")).toBeNull();
    expect(qa(".tile")).toHaveLength(4);
  });

  it("follows the switch while the page is open: off takes the pond away, on brings it back", async () => {
    const { live, actions } = await mount(true);
    const again = async (pond: boolean) => {
      await act(() => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1.0.0" openDiagnostics={() => {}} pond={pond} />, host); });
      await flush();
    };
    await act(() => { qa("[role=tablist] [role=tab]")[1]?.click(); });
    expect(q(".pond-list")).not.toBeNull();
    await again(false);
    expect(q("[role=tablist]")).toBeNull();
    expect(q(".pond, .pond-list")).toBeNull();
    expect(qa(".tile")).toHaveLength(4);
    await again(true);
    expect(qa("[role=tablist] [role=tab]").map((t) => t.textContent)).toEqual(["Pond", "List", "Numbers"]);
    expect(qa(".tile")).toHaveLength(0);
  });

  it("opens on the pond, with List and Numbers one press away", async () => {
    await mount(true);
    const tabs = qa("[role=tablist] [role=tab]");
    expect(tabs.map((t) => t.textContent)).toEqual(["Pond", "List", "Numbers"]);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(qa(".tile")).toHaveLength(0);
    // a calm sentence leads, before the picture
    expect(q(".pond-lead-t")?.textContent).toMatch(/^Calm\. Mini is using 12% of one processor core and 640 MB of memory/);
    expect(q(".pond-lead")?.classList.contains("warn")).toBe(false);
    // one labelled creature per part, each a button that says what it is using
    const all = qa(".pond .creature");
    expect(all).toHaveLength(4);
    expect(creature("webview").getAttribute("aria-label")).toBe("Web pages. Web pages are using 180 MB of memory and 5.5% of one processor core, across 2 processes. Within what Mini expects.");
    expect(creature("webview").classList.contains("fish")).toBe(true);
    await act(() => { tabs[2]?.click(); });
    expect(qa(".tile")).toHaveLength(4);
    expect(q(".pond")).toBeNull();
  });

  it("says what a creature is using when it is pointed at or focused", async () => {
    await mount(true);
    expect(q(".pond-say")?.textContent).toMatch(/Point at or focus a creature/);
    await act(() => { creature("terminal").dispatchEvent(new Event("mouseenter")); });
    expect(q(".pond-say")?.textContent).toContain("Terminals are using 50 MB of memory");
    expect(q(".pond-say")?.textContent).toContain("A build, a test run or a server");
    await act(() => { creature("terminal").dispatchEvent(new Event("mouseleave")); });
    await act(() => { creature("host").dispatchEvent(new FocusEvent("focus")); });
    expect(q(".pond-say")?.textContent).toContain("Mini is using 60 MB of memory");
  });

  it("pressing a creature shows its numbers and process rows, and Show all numbers goes to its row", async () => {
    await mount(true);
    await act(() => { creature("webview").click(); });
    expect(creature("webview").getAttribute("aria-expanded")).toBe("true");
    const d = q("#pond-detail") as HTMLElement;
    expect(d.querySelector("h2")?.textContent).toBe("Web pages");
    expect(d.textContent).toContain("WebKitWebProcess");
    expect(d.textContent).toContain("WebKitNetworkProcess");
    expect(d.textContent).toContain("180 MB");
    // pressing it again closes it
    await act(() => { creature("webview").click(); });
    expect(q("#pond-detail")).toBeNull();
    await act(() => { creature("webview").click(); });
    await act(() => { button("Show all numbers")?.click(); });
    await flush();
    expect(qa(".tile")).toHaveLength(4);
    // The Processes table is under Technical details, which opens itself for this.
    expect((q("details.sm-disc") as HTMLDetailsElement).open).toBe(true);
    expect(document.activeElement?.closest("tr")?.getAttribute("data-group")).toBe("webview");
  });

  it("adds no new way to stop anything: the pond's only buttons are creatures, Show, Close and Show all numbers", async () => {
    await mount(true, [heavyWeb(1000), heavyWeb(3000), heavyWeb(5000)]);
    await act(() => { creature("webview").click(); });
    const words = qa("main button").map((b) => b.textContent?.trim() ?? "");
    for (const w of words) expect(w).not.toMatch(/quit|kill|end task|suspend|stop|throttle|clear/i);
    expect(button("Clear cache…")).toBeNull();
    // More on the pond holds Refresh only: nothing that stops or clears, and no cache folder.
    await more();
    expect(menuRows()).toEqual(["Refresh"]);
    for (const w of menuRows()) expect(w).not.toMatch(/quit|kill|end task|suspend|stop|throttle|clear/i);
    expect(menuRows().some((w) => w.includes("Open cache folder"))).toBe(false);
    await more();
  });

  it("when a part is heavy the sentence leads, names it, and a button opens it", async () => {
    await mount(true, [heavyWeb(1000), heavyWeb(3000), heavyWeb(5000)]);
    expect(q(".pond-lead")?.classList.contains("warn")).toBe(true);
    expect(q(".pond-lead-t")?.textContent).toBe("Web pages are using 1.4 GB of memory, more than Mini expects.");
    expect(q(".pond-lead [role=status]")?.textContent).toBe("Heavy: Web pages.");
    expect(creature("webview").classList.contains("heavy")).toBe(true);
    expect(parseFloat(creature("webview").style.top)).toBeGreaterThanOrEqual(80);
    await act(() => { button("Show Web pages")?.click(); });
    expect(q("#pond-detail h2")?.textContent).toBe("Web pages");
    expect(button("Show Web pages")).toBeNull();
  });

  it("List is the same pond as text, heaviest first, each with its numbers", async () => {
    await mount(true, [heavyWeb(1000), heavyWeb(3000), heavyWeb(5000)]);
    await act(() => { qa("[role=tab]")[1]?.click(); });
    expect(q(".pond")).toBeNull();
    const items = qa(".pond-list li");
    expect(items).toHaveLength(4);
    expect(items[0]?.textContent).toContain("Web pages");
    expect(items[0]?.textContent).toContain("Heavy");
    expect(items[0]?.textContent).toContain("more memory than Mini expects for web pages");
    await act(() => { items[1]?.querySelector<HTMLElement>("button")?.click(); });
    expect(q("#pond-detail")).not.toBeNull();
  });
});
