// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { App, modeFor } from "../src/ui/App";
import type { Actions } from "../src/ui/Diagnostics";
import { cachesAskFrom } from "../src/core/showCaches";
import { fakeDeps, snapshot, settle } from "./fixtures";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));

const q = (s: string) => host.querySelector(s) as HTMLElement | null;
// A banner is the kit part: its root carries data-tone, its message is read as a live region.
const bannerText = (re: RegExp) => [...host.querySelectorAll<HTMLElement>("[data-tone]")].find((e) => re.test(e.textContent ?? "")) ?? null;
const qa = (s: string) => [...host.querySelectorAll(s)] as HTMLElement[];
const button = (text: string) => qa("button").find((b) => b.textContent?.includes(text))!;
// The header's More menu renders in a portal on document.body, so its rows are found on the document.
const more = () => act(() => { (host.querySelector('button[aria-label="More"]') as HTMLElement).click(); });
const row = (t: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.includes(t)) ?? null;
const pick = (t: string): HTMLElement => {
  const r = row(t);
  if (!r) throw new Error(`no More row "${t}"`);
  return r;
};
const diskSaid = () => q("section[aria-label=Disk] .sm-said");

async function mount(mode: "diagnostics" | "compact", act_: Partial<Actions> = {}, snaps = [snapshot({ t: 1000 }), snapshot({ t: 3000 }), snapshot({ t: 5000 })]) {
  const f = fakeDeps(snaps);
  const live = new Live(f.deps);
  await live.start();
  await f.fire(2000); await f.fire(2000);
  const actions: Actions = { copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(async () => ({ freedBytes: 380 * 1024 * 1024, folders: 2, skippedRunning: [] })), ...act_ };
  const openDiagnostics = vi.fn();
  await act(() => { render(<App mode={mode} live={live} actions={actions} appVersion="1.0.0" openDiagnostics={openDiagnostics} />, host); });
  return { live, actions, openDiagnostics, f };
}
const flush = () => act(async () => { await settle(); });

describe("which shape", () => {
  it("is the small status in the sidebar panel and the full page elsewhere", () => {
    expect(modeFor("status", undefined)).toBe("compact");
    expect(modeFor("diagnostics", "sidebar-panel")).toBe("compact");
    expect(modeFor("diagnostics", "full-page")).toBe("diagnostics");
    expect(modeFor("diagnostics", undefined)).toBe("diagnostics");
  });
});

describe("Compact (sidebar panel)", () => {
  it("shows processor, memory and disk with a link to the full page", async () => {
    const { openDiagnostics } = await mount("compact");
    expect(host.textContent).toContain("12%");
    expect(host.textContent).toContain("640 MB");
    expect(host.textContent).toContain("2.29 GB");
    expect(host.textContent).toContain("Mini only");
    expect(qa("svg").length).toBeGreaterThanOrEqual(2);
    await act(() => { button("Details").click(); });
    expect(openDiagnostics).toHaveBeenCalledOnce();
  });
  it("while Mini does not answer, does not say how it runs: that was the last reading", async () => {
    let down = false;
    const f = fakeDeps(() => (down ? Object.assign(new Error("x"), { code: "network" }) : snapshot()));
    const live = new Live(f.deps);
    await live.start();
    await act(() => { render(<App mode="compact" live={live} actions={{} as Actions} appVersion="1" openDiagnostics={() => {}} />, host); });
    expect(q(".c-answer")).toBeTruthy();
    down = true;
    await act(async () => { await live.tick(); await settle(); });
    expect(q('[data-tone="warn"]')).toBeTruthy();
    expect(q(".c-answer")).toBeNull();
  });
  it("says what it is waiting for, or what went wrong, before the first reading", async () => {
    const f = fakeDeps(() => Object.assign(new Error("x"), { code: "unsupported_role" }));
    const live = new Live(f.deps);
    await live.start();
    await act(() => { render(<App mode="compact" live={live} actions={{} as Actions} appVersion="1" openDiagnostics={() => {}} />, host); });
    expect(q("[role=alert]")?.textContent).toMatch(/cannot report/);
    // A missing grant is the access banner instead (access-taken.ui.test.tsx).
    const g = fakeDeps(() => Object.assign(new Error("x"), { code: "capability_not_granted" }));
    const denied = new Live(g.deps);
    await denied.start();
    await act(() => { render(<App mode="compact" live={denied} actions={{} as Actions} appVersion="1" openDiagnostics={() => {}} />, host); });
    expect(q("[data-access-taken]")?.textContent).toMatch(/not allowed to see Mini's resource use/);
  });
});

describe("Diagnostics (full page)", () => {
  it("shows the tiles, charts with a legend, the disk by folder, the processes and the health", async () => {
    await mount("diagnostics");
    expect(q("h1")!.textContent).toBe("Diagnostics");
    expect(host.textContent).toContain("Mini only, never your other programs");
    expect(qa(".tile")).toHaveLength(4);
    expect(qa("svg[role=slider]").length).toBeGreaterThanOrEqual(2);
    // a legend for >= 2 series, naming each part of Mini
    const legend = host.textContent;
    for (const n of ["Mini", "Web pages", "Chromium engine", "Terminals"]) expect(legend).toContain(n);
    // disk ranked largest first, tiny folders hidden
    const names = qa(".bars[aria-label='Disk use by folder'] .bar-name").map((e) => e.textContent);
    expect(names).toEqual(["Engine packs", "Caches", "Browser data", "Mini data", "App packages"]);
    expect(qa("table").some((t) => t.textContent.includes("WebKitWebProcess"))).toBe(true);
    expect(host.textContent).toContain("Response delay");
    expect(q('[title="Event loop lag"]')).not.toBeNull();
  });

  it("labels the time axis once per tick, also with only two readings (no label drawn on top of another)", async () => {
    await mount("diagnostics", {}, [snapshot({ t: 1000 }), snapshot({ t: 3000 })]);
    for (const svg of qa("svg[role=slider]")) {
      const texts = [...svg.querySelectorAll("text.axis")];
      const bottom = Math.max(...texts.map((t) => Number(t.getAttribute("y"))));
      const xs = texts.filter((t) => Number(t.getAttribute("y")) === bottom).map((t) => t.getAttribute("x"));
      expect(xs.length).toBeGreaterThan(0);
      expect(new Set(xs).size).toBe(xs.length);
    }
  });

  it("offers the same numbers as a table", async () => {
    await mount("diagnostics");
    await more();
    await act(() => { pick("Show charts as tables").click(); });
    expect(qa("section[aria-label=Processor] table").length).toBe(1);
    expect(qa("section[aria-label=Memory] table").length).toBe(1);
    await more();
    expect(pick("Show charts as tables").getAttribute("aria-current")).toBe("true");
  });

  it("puts Clear cache on the caches row only, and Open cache folder under More", async () => {
    await mount("diagnostics");
    expect(qa("button").filter((b) => b.textContent === "Clear cache…")).toHaveLength(1);
    expect(button("Clear cache…").closest("li")?.textContent).toContain("Caches");
    expect(qa("button").filter((b) => b.textContent === "Open folder")).toHaveLength(0);
    await more();
    expect(row("Open cache folder")).not.toBeNull();
  });

  it("asks before clearing, says what stays, and does nothing on Keep", async () => {
    const { actions } = await mount("diagnostics");
    expect(q("[role=alertdialog]")).toBeNull();
    await act(() => { button("Clear cache…").click(); });
    const dlg = q("[role=alertdialog]")!;
    expect(dlg.textContent).toContain("Clear 380 MB of caches?");
    expect(dlg.textContent).toMatch(/sign-ins, history, settings and files stay/);
    await act(() => { button("Keep caches").click(); });
    expect(q("[role=alertdialog]")).toBeNull();
    expect(actions.clearCaches).not.toHaveBeenCalled();
  });

  it("clears only after the confirm button, then reports what was freed", async () => {
    const { actions } = await mount("diagnostics");
    await act(() => { button("Clear cache…").click(); });
    await act(() => { button("Clear caches").click(); });
    await flush();
    expect(actions.clearCaches).toHaveBeenCalledOnce();
    expect(diskSaid()?.textContent).toBe("Cleared 380 MB of caches.");
    expect(diskSaid()?.closest("[role=status]")).not.toBeNull();
    expect(q("[role=alertdialog]")).toBeNull();
  });

  it("explains when a running browser kept its cache, and shows a failure in words", async () => {
    await mount("diagnostics", { clearCaches: async () => ({ freedBytes: 0, folders: 0, skippedRunning: ["chromium"] }) });
    await act(() => { button("Clear cache…").click(); });
    await act(() => { button("Clear caches").click(); });
    await flush();
    expect(diskSaid()?.textContent).toMatch(/still running/);
    render(null, host);
    await mount("diagnostics", { openCacheFolder: async () => { throw new Error("The folder could not be opened."); } });
    await more();
    await act(() => { pick("Open cache folder").click(); });
    await flush();
    expect(diskSaid()?.textContent).toBe("The folder could not be opened.");
    expect(diskSaid()?.getAttribute("role")).toBe("alert");
  });

  it("opened from the widget's Free up, asks about the caches at once, once for each press, and clears nothing by itself", async () => {
    const { live, actions } = await mount("diagnostics");
    const open = (ask: object | null) => act(() => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1.0.0" openDiagnostics={() => {}} cachesAsk={ask} />, host); });
    await open(cachesAskFrom({ show: "caches" }));
    await flush();
    expect(q("[role=alertdialog]")?.textContent).toContain("Clear 380 MB of caches?");
    expect(document.activeElement?.textContent).toBe("Keep caches");
    expect(actions.clearCaches).not.toHaveBeenCalled();
    await act(() => { button("Keep caches").click(); });
    expect(q("[role=alertdialog]")).toBeNull();
    await flush();
    expect(q("[role=alertdialog]")).toBeNull();
    await open(cachesAskFrom({ show: "caches" }));
    await flush();
    expect(q("[role=alertdialog]")).not.toBeNull();
    expect([cachesAskFrom(undefined), cachesAskFrom({ show: "x" })]).toEqual([null, null]);
  });
  it("offers no Clear cache when there is nothing Mini can clear", async () => {
    const s = snapshot();
    s.disk.categories = s.disk.categories.map((c) => (c.id === "caches" ? { ...c, clearableBytes: 0 } : c));
    await mount("diagnostics", {}, [s]);
    expect(button("Clear cache…")).toBeUndefined();
    expect(host.textContent).toContain("Nothing Mini can clear right now");
  });

  it("copies a redacted report, and shows the text to copy by hand when the system refuses", async () => {
    const copy = vi.fn(async (_t: string) => true);
    await mount("diagnostics", { copy });
    await more();
    await act(() => { pick("Copy diagnostics").click(); });
    await flush();
    const text = copy.mock.calls[0][0] as string;
    expect(text).toContain("Mini diagnostics (System Monitor 1.0.0)");
    expect(text).not.toMatch(/https?:|@|\/Users\//);
    expect(q("main > [role=status]")?.textContent).toMatch(/Diagnostics copied/);
    expect(bannerText(/Diagnostics copied/)).toBeNull();
    render(null, host);
    await mount("diagnostics", { copy: async () => false });
    await more();
    await act(() => { pick("Copy diagnostics").click(); });
    await flush();
    expect((q("textarea.report") as HTMLTextAreaElement).value).toContain("Mini diagnostics");
    await act(() => { button("Done").click(); });
    expect(q("textarea.report")).toBeNull();
  });

  it("asks the host to count the disk again from More, Measure disk again", async () => {
    const { f } = await mount("diagnostics");
    await more();
    await act(() => { pick("Measure disk again").click(); });
    await flush();
    expect(f.calls.some((c) => c.op === "disk")).toBe(true);
  });
});

describe("a look that failed, and updates that are paused", () => {
  const openWith = async (snaps: (n: number) => ReturnType<typeof snapshot> | Error) => {
    const f = fakeDeps(snaps);
    const live = new Live(f.deps);
    await live.start();
    if (!host.isConnected) document.body.append(host);
    await act(() => { render(<App mode="diagnostics" live={live} actions={{} as Actions} appVersion="1" openDiagnostics={() => {}} />, host); });
    return { live, f };
  };
  const press = async (text: string) => { const b = button(text); b.focus(); act(() => { b.click(); }); await new Promise((r) => setTimeout(r, 20)); }; // drawn as in the app, not held back by act

  it("looks again on Try again, before the first numbers and later, and puts the keyboard on More", async () => {
    let bad = true;
    const { f } = await openWith((n) => bad ? new Error("Mini did not answer.") : snapshot({ t: 1000 * n }));
    expect(bannerText(/Mini did not answer\./)).toBeTruthy();
    await press("Try again");
    expect(button("Try again")).toBeTruthy(); // still failing: still offered
    bad = false;
    await press("Try again");
    expect(q(".tiles")).toBeTruthy();
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("More"));
    bad = true;
    await act(async () => { await f.fire(2000); });
    expect(bannerText(/did not answer/)).toBeTruthy();
    bad = false;
    await press("Try again");
    expect(bannerText(/did not answer/)).toBeNull();
  });

  it("offers no second look where none can help", async () => {
    await openWith(() => Object.assign(new Error("x"), { code: "unsupported_role" }));
    expect(bannerText(/cannot report/)).toBeTruthy();
    expect(button("Try again")).toBeUndefined();
  });

  it("resumes updates from where it says they are paused", async () => {
    const { live } = await mount("diagnostics");
    expect(button("Resume")).toBeUndefined();
    await act(() => live.setPaused(true));
    expect(q(".page-h")?.textContent).toContain("(paused). Resume");
    await press("Resume");
    expect(live.paused).toBe(false);
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("More"));
  });
});
