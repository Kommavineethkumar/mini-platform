// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startAlerts } from "../src/alerts/feed";
import { noAlerts, packAlerts } from "../src/alerts/model";
import { ALERTS_KEY } from "../src/alerts/store";
import { Live } from "../src/live";
import type { PartAsk } from "../src/part/model";
import { startTimeline } from "../src/timeline/feed";
import { DAY, emptyRecord, fold, HOUR, MINUTE, pack } from "../src/timeline/record";
import { RECORD_KEY, TURN_KEY } from "../src/timeline/store";
import { App } from "../src/ui/App";
import { fakeDeps, settle, snapshot } from "./fixtures";
import { kindsDisk } from "./space.fixtures";

const NOW = new Date(2026, 2, 3, 12, 0).getTime(), MB = 1024 ** 2;
const host = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, host); localStorage.clear(); });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const q = (s: string) => host.querySelector<HTMLElement>(s);
const page = () => must(q("main.pt"));
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 25)); });
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).focus(); must(el).click(); await settle(); }); await tick(); };
const named = (t: string, inside: ParentNode = host) => must([...inside.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === t));

function kept() {
  let r = emptyRecord();
  for (let t = NOW - 2 * DAY; t < NOW; t += 5 * MINUTE) {
    const web = t > NOW - 3 * HOUR && t < NOW - 2 * HOUR ? 1300 : 400;
    r = fold(r, [{ t, cpu: 5, mem: (200 + web) * MB, g: { host: [1, 170 * MB], webview: [4, web * MB], ...(t < NOW - DAY ? { "service:dev.mini.editor/lsp": [1, 30 * MB] as [number, number] } : {}) } }], t, { startedAt: t - 1000 });
  }
  return pack({ ...r, savedAt: NOW });
}
async function mount(ask: PartAsk | null = null) {
  const live = new Live(fakeDeps([snapshot({ t: NOW, disk: kindsDisk() })]).deps), openPage = vi.fn();
  const alert = { id: "mem-1", what: "mem", limit: 1024 * MB, from: NOW - 3 * HOUR, to: NOW - 2 * HOUR, end: "calm", top: 1500 * MB, topAt: NOW - 2.5 * HOUR, part: "Web pages", folder: null, told: "yes" };
  const kv = new Map<string, unknown>([[RECORD_KEY, kept()], [TURN_KEY, 1], [ALERTS_KEY, packAlerts({ ...noAlerts(), on: true, episodes: [alert] } as never)]]);
  const cap = async (_c: string, op: string) => op === "getMany" ? { values: Object.fromEntries(kv) } : op === "compareExchangeMany" ? { swapped: true } : { samples: [], schedules: [] };
  startAlerts(startTimeline(live, { cap: cap as never, now: () => NOW }), cap as never);
  await live.start();
  await Promise.all([import("../src/timeline/TimelineCard"), import("../src/alerts/LimitsCard")]);
  const actions = { copy: async () => true, openCacheFolder: async () => {}, clearCaches: async () => ({ freedBytes: 0, folders: 0, skippedRunning: [] }), openPage };
  const draw = (partAsk: PartAsk | null) => act(async () => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1" openDiagnostics={() => {}} partAsk={partAsk} />, host); await settle(); });
  await draw(ask);
  await tick();
  return { live, openPage, draw };
}

describe("the page of one part of Mini", () => {
  it("opens from its name in the bars and goes back to that name", async () => {
    await mount();
    await press(q('.bars [data-part="Web pages"]'));
    expect(document.activeElement?.textContent).toBe("Web pages");
    expect(document.activeElement?.tagName).toBe("H1");
    expect(page().querySelector(".pt-now")?.textContent).toBe("Running now");
    expect(page().querySelector(".pt-over .card-h p")?.textContent).toBe("Usually about 400 MB of memory.");
    expect([...page().querySelectorAll(".pt-tiles .tile-l")].map((e) => e.textContent)).toEqual(["Memory now", "Processor now"]);
    expect([...page().querySelectorAll(".pt-procs tbody th")].map((e) => e.textContent)).toEqual(["Runs apps and pages you have openWebKitWebProcess", "Loads pages from the internetWebKitNetworkProcess"]);
    expect(q(".sm-behind")?.style.display).toBe("none");
    await press(named("Diagnostics", page()));
    expect(q("main.pt")).toBeNull();
    expect((document.activeElement as HTMLElement).closest(".bars")).not.toBeNull();
    expect((document.activeElement as HTMLElement).dataset.part).toBe("Web pages");
  });
  it("opens from Processes and from a moment in Over time, which is still there after Back", async () => {
    await mount();
    await press(q('tr[data-group="terminal"] [data-part]'));
    expect(page().querySelector("h1")?.textContent).toBe("Terminals");
    await press(named("Diagnostics", page()));
    expect(document.activeElement?.closest("tr")?.dataset.group).toBe("terminal");
    await press(must(q(".tl-notes button")));
    const moment = q(".tl-read .tl-fig")?.textContent;
    expect(moment).not.toMatch(/Latest/);
    await press(q('.tl-parts [data-part="Mini"]'));
    expect(page().querySelector("h1")?.textContent).toBe("Mini");
    await press(named("Diagnostics", page()));
    expect(q(".tl-read .tl-fig")?.textContent).toBe(moment);
    expect((document.activeElement as HTMLElement).closest(".tl-parts")).not.toBeNull();
  });
  it("opens from the space map for a folder that parts keep things in, and goes back there", async () => {
    await mount();
    await press(named("Open space map"));
    await press(q(".sp-row[data-id=engines]"));
    await press(q('.sp-about [data-part="Chromium engine"]'));
    expect([...page().querySelectorAll(".pt-tiles .tile")].at(-1)?.textContent).toBe("Disk1.76 GBall browsers for Mini together");
    await press(named("Space map", page()));
    expect(q(".sp-h h1")?.textContent).toBe("Space map");
    expect((document.activeElement as HTMLElement).dataset.part).toBe("Chromium engine");
  });
  it("goes to the moment of a past alert, and through the line with the keys", async () => {
    await mount({ name: "Web pages" });
    await press(page().querySelector<HTMLElement>(".lim-past li button"));
    const chart = must(page().querySelector<HTMLElement>(".tl-chart"));
    expect(page().querySelector(".pt-read")?.textContent).toMatch(/^9:3\d AM: 1\.27 GB, much more than usual\. That was \d+% of what Mini used\.$/);
    expect(chart.getAttribute("aria-label")).toBe("Web pages, memory over time. Use the arrow keys to go from moment to moment.");
    await act(async () => { chart.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })); await settle(); });
    expect(page().querySelector(".pt-read")?.textContent).toMatch(/^12:00 PM: 180 MB, less than usual/);
  });
  it("is calm about a part that stopped, and says what is recorded", async () => {
    await mount({ name: "Editor helper" });
    expect(page().querySelector(".pt-now")?.textContent).toBe("Not running now");
    expect(page().querySelector(".pt-h")?.textContent).toMatch(/It was last among Mini's largest parts yesterday, 11:\d\d AM, with 30 MB of memory\./);
    expect(page().querySelector(".pt-tiles, .pt-procs")).toBeNull();
    expect(page().querySelector("[aria-label='What you can do']")?.textContent).not.toMatch(/turn it off/);
  });
  it("does not repeat a name nothing here knows, and a link while the page is open goes on to the next part", async () => {
    const { draw } = await mount({ name: "Prize winner" });
    expect(page().textContent).not.toContain("Prize");
    expect(page().querySelector("h1")?.textContent).toBe("Not found");
    await draw({ name: "Mini" });
    await tick();
    expect(page().querySelector("h1")?.textContent).toBe("Mini");
    await press(named("Diagnostics", page()));
    expect((document.activeElement as HTMLElement).dataset.part).toBe("Mini");
  });
});
