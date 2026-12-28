// @vitest-environment happy-dom
// More › About this app (docs/design/builder-no-code.md, part 2): what it says comes from the app itself, an offer writes in the
// chat box and sends nothing, and the check says what went wrong in words with a way to ask for a fix.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SmokeResult } from "../src/core/app/smoke";
import { viewsOf } from "../src/core/app/planread";
import { fieldWords, inMini, keptThings, reachOf, screensOf, whatItDoes } from "../src/core/appDetails";
import type { AppDraft } from "../src/core/types";
import { AppDetails, type AppDetailsProps } from "../src/ui/AppDetails";

const tables = `<script type="application/json" data-mini-tables>{"deals":{"one":"deal","title":"company","fields":{"value":"number","company":"text!","followUp":"date"}}}</script>`;
const page = (head: string, script: string) => `<!doctype html><html lang="en"><head><title>Deals</title>${head}</head><body><h1>Deals</h1><script>${script}</script></body></html>`;
const plan = "APP: Deals\n\nVIEWS:\n- **Board**: every deal by stage\n- Report: what is open this month\n\nFEATURES:\n- Add a deal\n- Move a deal to its next stage\n\nDONE WHEN:\n- A new deal shows";
const app = (html: string, over: Partial<AppDraft> = {}): AppDraft => ({
  html, header: { name: "Deals", description: "Deals by stage.", icon: "users", permissions: [] },
  turns: [
    { ask: "Deals", say: "Made it.", status: "done", at: 1, plan } as AppDraft["turns"][number],
    { ask: "Export", say: "Done.", status: "done", at: 2, plan: "CHANGE: Export the deals as a file" } as AppDraft["turns"][number],
  ],
  head: 1, snapshots: {}, ...over,
});
const plain = app(page("", "document.title"));
const rich = app(page(tables, `mini.table("deals").all(); localStorage.setItem("app:widget", "{}");`));

describe("what the sheet says", () => {
  it("names what the app keeps, the record's own name first, in words", () => {
    expect(fieldWords("followUp")).toBe("follow up");
    expect(fieldWords("due_date")).toBe("due date");
    expect(keptThings(rich)).toEqual([{ name: "Deals", fields: "Company, value, follow up" }]);
    expect(keptThings(plain)).toEqual([]);
  });

  it("offers only what the app does not do yet", () => {
    expect(inMini(plain).offers.map((o) => o.key)).toEqual(["records", "widget", "add", "reminders", "jobs"]);
    expect(inMini(rich).offers.map((o) => o.key)).toEqual(["files", "add", "reminders", "jobs"]);
    const withFile = tables.replace('"followUp":"date"', '"followUp":"date","contract":"file"');
    expect(inMini(app(page(withFile, "document.title"))).offers.map((o) => o.key)).not.toContain("files");
    const job = `<script type="text/mini-job" id="digest" data-title="Write the morning digest" data-daily="08:30">return "Done";</script>`;
    expect(inMini(app(page(job, "document.title"))).offers.map((o) => o.key)).not.toContain("jobs");
    expect(inMini(rich).now.join(" ")).toMatch(/show its deals on your Dashboard.*look up its deals/);
  });

  it("reads the screens and what you can do from the plans up to the version on screen", () => {
    expect(screensOf(plain)).toEqual([{ name: "Board", about: "Every deal by stage" }, { name: "Report", about: "What is open this month" }]);
    expect(viewsOf("VIEWS: One view\nFEATURES:\n- Add")).toEqual([]);
    expect(whatItDoes(plain)).toEqual(["Add a deal", "Move a deal to its next stage", "Export the deals as a file"]);
    expect(whatItDoes({ ...plain, head: 0 })).not.toContain("Export the deals as a file");
  });

  it("reads the screens from the page on screen, so one added or taken away later is right", () => {
    const views = (...names: string[]) => names.map((n) => `<section data-tab="${n}"></section>`).join("");
    expect(screensOf({ ...plain, html: page(views("Board", "Report", "Team"), "") })).toEqual([
      { name: "Board", about: "Every deal by stage" }, { name: "Report", about: "What is open this month" }, { name: "Team", about: "" },
    ]);
    expect(screensOf({ ...plain, html: page(views("report", "Follow-ups"), "") }).map((v) => v.name)).toEqual(["Report", "Follow-ups"]);
    expect(screensOf({ ...plain, html: page(views("Board"), "") })).toEqual([]);
    expect(screensOf({ ...plain, html: page(`${views("Board")}<div data-tab='Q&amp;A'></div><!-- ${views("Old")} -->`, `x = '<section data-tab="' + v + '">'`) }).map((v) => v.name)).toEqual(["Board", "Q&A"]);
    expect(screensOf({ ...plain, html: page("", "el.innerHTML = `<section data-tab=\"${view}\"></section>`") }).map((v) => v.name)).toEqual(["Board", "Report"]);
  });

  it("puts what Mini asks about first", () => {
    const net = app(page("", `mini.net.fetch("https://api.example.com/a"); localStorage.setItem("a", "1");`), {
      header: { name: "Deals", description: "", icon: "users", permissions: [], uses: [{ id: "net.fetch", reason: "Rates.", hosts: ["api.example.com"] }] },
    });
    const reach = reachOf(net);
    expect(reach[0]).toMatchObject({ id: "net.fetch", asks: true });
    expect(reach.slice(1).every((r) => !r.asks)).toBe(true);
  });
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
const press = (label: string) => act(async () => { button(label)?.click(); await new Promise((r) => setTimeout(r, 0)); });
const passed: SmokeResult = { run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} };
async function show(over: Partial<AppDetailsProps> = {}) {
  const p: AppDetailsProps = {
    name: "Deals", version: "Version 2", description: "Deals by stage.", app: rich, check: async () => passed,
    onAsk: vi.fn(), onDownload: vi.fn(), onClose: vi.fn(), ...over,
  };
  await act(async () => { render(<AppDetails {...p} />, root); });
  return p;
}

describe("what the sheet does", () => {
  it("an offer closes the sheet and hands its words to the chat box", async () => {
    const p = await show();
    await press("Remind me");
    expect(p.onClose).toHaveBeenCalledOnce();
    expect(p.onAsk).toHaveBeenCalledWith("Remind me with a notification when something in this app is due.");
  });

  it("a screen, a new screen and a list each start a sentence for the person to finish", async () => {
    const by = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    let p = await show();
    await act(async () => { by("Change the Report screen")?.click(); });
    expect(p.onClose).toHaveBeenCalledOnce();
    expect(p.onAsk).toHaveBeenCalledWith("On the Report screen, ");
    p = await show();
    await press("Add a screen");
    expect(p.onAsk).toHaveBeenCalledWith("Add a screen that shows ");
    p = await show();
    await act(async () => { by("Keep one more detail in Deals")?.click(); });
    expect(p.onAsk).toHaveBeenCalledWith("In Deals, also keep ");
  });

  it("calls each screen what its tab says, so its picture and Open are found", async () => {
    const onScreen = vi.fn();
    const names = ["Deal board", "Monthly report"];
    await show({ names, pictures: names.map((name) => ({ name, doc: `<p>${name}</p>` })), onScreen });
    const by = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(by("Open the Deal board screen")).toBeTruthy();
    expect(by("Change the Monthly report screen")).toBeTruthy();
    await act(async () => { by("Open the Monthly report screen")?.click(); });
    expect(onScreen).toHaveBeenCalledWith("Monthly report");
  });

  it("offers a small app its second screen", async () => {
    const p = await show({ app: { ...rich, turns: rich.turns.map((t) => ({ ...t, plan: undefined })) } });
    expect(root.textContent).toContain("give a part of it a screen of its own");
    await press("Add a screen");
    expect(p.onAsk).toHaveBeenCalledWith("Add a screen that shows ");
  });

  it("shows the screens as they look: a press opens one, Change starts an ask, and a picture allows nothing to run", async () => {
    const onScreen = vi.fn();
    const pictures = [{ name: "Board", doc: "<p>Board</p>" }];
    const p = await show({ pictures, onScreen });
    const by = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect([...root.querySelectorAll(".bd-about-screens iframe")].map((f) => f.getAttribute("sandbox"))).toEqual([""]);
    // The Report screen's picture has not come yet: its name and Change are there, and nothing to press on an empty frame.
    expect(by("Open the Report screen")).toBeNull();
    await act(async () => { by("Change the Report screen")?.click(); });
    expect(p.onAsk).toHaveBeenCalledWith("On the Report screen, ");
    await act(async () => { by("Open the Board screen")?.click(); });
    expect(onScreen).toHaveBeenCalledWith("Board");
    expect(p.onClose).toHaveBeenCalledTimes(2);
  });

  it("shows an app of one screen that screen, and where a second would go", async () => {
    const p = await show({ app: { ...rich, turns: rich.turns.map((t) => ({ ...t, plan: undefined })) }, pictures: [{ name: "", doc: "<p>All</p>" }] });
    expect(root.querySelectorAll(".bd-about-screens iframe")).toHaveLength(1);
    expect(root.textContent).toContain("give a part of it a screen of its own");
    await press("Add a screen");
    expect(p.onAsk).toHaveBeenCalledWith("Add a screen that shows ");
  });

  it("says each thing a list keeps by itself", async () => {
    await show();
    expect([...root.querySelectorAll(".bd-about-fields > li")].map((l) => l.textContent)).toEqual(["Company", "value", "follow up"]);
  });

  it("says when the check finds nothing", async () => {
    await show();
    await press("Check");
    expect(root.textContent).toContain("No problems found");
    expect(button("Check again")).toBeTruthy();
  });

  it("says what is wrong and asks for a fix in the chat", async () => {
    const p = await show({ check: async () => ({ ...passed, problems: [{ code: "js.error", severity: "error", message: "count is not defined" }] }) });
    await press("Check");
    expect(root.textContent).toContain("count is not defined");
    await press("Ask for a fix");
    expect(p.onAsk).toHaveBeenCalledWith("Fix this: count is not defined");
  });

  it("a screen reader hears from the sheet itself how the download went, and one press is one file", async () => {
    const p = await show({ downloaded: { at: 1, ok: true, text: "Downloaded deals.minipkg", sub: "Look for it in your Downloads folder." } });
    expect([...root.querySelectorAll('[role="status"]')].map((n) => n.textContent)).toContain("Downloaded deals.minipkg. Look for it in your Downloads folder.");
    await press("Download");
    expect(p.onDownload).toHaveBeenCalledOnce();
    const waiting = await show({ downloading: true });
    await press("Download");
    expect(waiting.onDownload).not.toHaveBeenCalled();
  });
});
