// @vitest-environment happy-dom
// Clear browsing data and Forget this site (PAR10): nothing is cleared until the person presses the button that says so; the
// host is asked with exactly what was chosen; the answer, or why nothing was cleared, is one plain line.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const { clearData, forgetSiteAnswers } = vi.hoisted(() => ({ clearData: vi.fn(), forgetSiteAnswers: vi.fn() }));
vi.mock("../webview", () => ({ wv: { clearData } }));
vi.mock("../live", () => ({ forgetSiteAnswers }));
vi.mock("../myDetails", () => ({ loadDetails: async () => ({ sets: savedDetails.sets }) }));
const savedDetails: { sets: unknown[] } = { sets: [] };

import { ClearDataPanel, ForgetSite } from "./ClearData";
import { detailsDialog } from "../detailsDialog";
import { currentEngine, engines } from "../engines/registry";
import { clearSummary } from "./clearSummary";

let root: HTMLElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const show = async (node: preact.VNode) => { await act(async () => { render(node, root); }); await flush(); };
const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const press = async (text: string) => {
  const b = button(text);
  if (!b) throw new Error(`no button ${text}`);
  await act(async () => { b.click(); });
  await flush();
};
const choose = async (label: string) => {
  const input = [...root.querySelectorAll("label")].find((l) => l.textContent?.trim() === label)?.querySelector("input");
  if (!input) throw new Error(`no choice ${label}`);
  await act(async () => { input.click(); });
  await flush();
};
const type = async (text: string) => {
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Site to clear"]');
  if (!input) throw new Error("no site field");
  await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
};
const refusal = (reason: string) => Object.assign(new Error("refused"), { code: "unsupported_role", detail: { code: "unsupported", reason } });

beforeEach(() => {
  vi.clearAllMocks();
  clearData.mockResolvedValue({ cleared: true, engine: "system", store: "personal", kinds: [] });
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => { render(null, root); root.remove(); });

describe("Clear browsing data", () => {
  it("says that the details saved for forms stay, and opens them, only when there are any", async () => {
    savedDetails.sets = [];
    await show(<ClearDataPanel onClose={() => {}} />);
    await flush();
    expect(root.textContent).not.toContain("filling in forms");
    render(null, root);
    savedDetails.sets = [{}];
    await show(<ClearDataPanel onClose={() => {}} />);
    await vi.waitFor(() => expect(root.textContent).toContain("The details you saved for filling in forms stay too."));
    await press("Edit or delete them");
    expect(detailsDialog.value).toEqual({ tabId: null });
    expect(clearData).not.toHaveBeenCalled();
    detailsDialog.value = null; savedDetails.sets = [];
  });
  it("clears nothing until Clear is pressed, then asks for exactly what was chosen", async () => {
    vi.setSystemTime(new Date(2026, 11, 16, 15, 30));
    await show(<ClearDataPanel onClose={() => {}} />);
    expect(clearData).not.toHaveBeenCalled();
    await choose("Cached images and files");
    await press("Clear");
    expect(clearData).toHaveBeenCalledTimes(1);
    expect(clearData.mock.calls[0][0]).toEqual({ store: "personal", kinds: ["cookies", "storage"], since: new Date(2026, 11, 16, 14, 30).getTime() });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Cleared cookies and site data from the last hour.");
    expect(button("Done")).toBeTruthy();
    vi.useRealTimers();
  });

  it("clears one site for all time", async () => {
    await show(<ClearDataPanel onClose={() => {}} />);
    await choose("Everything");
    await choose("One site");
    expect(button("Clear")?.disabled).toBe(true);
    await type("not a site");
    expect(root.textContent).toContain("Type a site such as example.com.");
    expect(button("Clear")?.disabled).toBe(true);
    await type("https://www.example.com/news");
    await press("Clear");
    expect(clearData.mock.calls[0][0]).toEqual({ store: "personal", kinds: ["cookies", "cache", "storage"], origins: ["https://www.example.com", "http://www.example.com"] });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Cleared cookies, cached files and site data for example.com.");
  });

  it("cannot clear with nothing ticked", async () => {
    await show(<ClearDataPanel onClose={() => {}} />);
    for (const k of ["Cookies and sign-ins", "Cached images and files", "Site data"]) await choose(k);
    expect(button("Clear")?.disabled).toBe(true);
  });

  it("says plainly when the engine cannot do what was chosen", async () => {
    clearData.mockRejectedValueOnce(refusal("storage_all_sites"));
    await show(<ClearDataPanel onClose={() => {}} />);
    await press("Clear");
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("This engine can clear site data only for a site you name. Name a site, or leave out Site data. Nothing was cleared.");
    clearData.mockRejectedValueOnce(refusal("unsupported"));
    await press("Clear");
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("The engine Mini browses with can’t clear browsing data yet. Nothing was cleared.");
    expect(button("Cancel")).toBeTruthy();
  });

  it("names the engine only where another one keeps data of its own", async () => {
    const engine = (id: string, builtIn: boolean, downloaded: boolean) => ({ id, label: id, family: builtIn ? "system" : "chromium", builtIn, downloaded, available: true }) as unknown as (typeof engines.value)[number];
    const said = "Removes what sites stored on this device for your personal tabs";
    try {
      engines.value = [engine("system", true, false), engine("chromium", false, false)];
      await show(<ClearDataPanel onClose={() => {}} />);
      expect(root.textContent).toContain(`${said}. Your history stays`);
      await act(async () => { engines.value = [engine("system", true, false), engine("chromium", false, true)]; });
      expect(root.textContent).toContain(`${said} in the built-in engine. Your history stays`);
    } finally { engines.value = []; }
  });

  it("closes on Cancel without clearing", async () => {
    const close = vi.fn();
    await show(<ClearDataPanel onClose={close} />);
    await press("Cancel");
    expect(close).toHaveBeenCalled();
    expect(clearData).not.toHaveBeenCalled();
  });
});

describe("Forget this site", () => {
  const tab = { id: "t1", url: "https://news.example.com/today", private: false, agent: false, profile: "project-acme" };

  it("asks first, naming the site, and Cancel forgets nothing", async () => {
    await show(<ForgetSite tab={tab} />);
    await press("Forget this site");
    expect(root.textContent).toContain("Forget news.example.com?");
    expect(clearData).not.toHaveBeenCalled();
    await press("Cancel");
    expect(clearData).not.toHaveBeenCalled();
    expect(forgetSiteAnswers).not.toHaveBeenCalled();
  });

  it("clears the site's cookies and site data in the tab's profile and engine, then its permission answers", async () => {
    await show(<ForgetSite tab={tab} engine="dev.cr" />);
    await press("Forget this site");
    await press("Forget");
    expect(clearData.mock.calls[0][0]).toEqual({
      store: "project-acme", kinds: ["cookies", "storage"], origins: ["https://news.example.com", "http://news.example.com"], engine: "dev.cr",
    });
    expect(forgetSiteAnswers).toHaveBeenCalledWith("https://news.example.com", "project-acme");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Forgot news.example.com. You are signed out of it here.");
  });

  it("forgets nothing when the engine refuses, and says why", async () => {
    clearData.mockRejectedValueOnce(refusal("unsupported"));
    await show(<ForgetSite tab={{ ...tab, profile: undefined }} />);
    await press("Forget this site");
    await press("Forget");
    expect(clearData.mock.calls[0][0].store).toBe("personal");
    expect(forgetSiteAnswers).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("can’t clear browsing data yet");
  });

  it("is not offered on private or Agent tabs, or on pages that are not web sites", async () => {
    for (const t of [{ ...tab, private: true }, { ...tab, agent: true }, { ...tab, url: "mini://history" }, { ...tab, url: "about:blank" }]) {
      await show(<ForgetSite tab={t} />);
      expect(button("Forget this site"), t.url).toBeUndefined();
    }
  });
});

describe("Clear browsing data with an engine pack", () => {
  afterEach(() => { currentEngine.value = undefined; });
  it("starts at Everything with Site data unticked, so the first press is not refused", async () => {
    currentEngine.value = "dev.mini.engine.chromium";
    await show(<ClearDataPanel onClose={() => {}} />);
    const checked = (label: string) => [...root.querySelectorAll("label")].find((l) => l.textContent?.trim() === label)?.querySelector("input")?.checked;
    expect(checked("Everything")).toBe(true);
    expect(checked("Last hour")).toBe(false);
    expect(checked("Site data")).toBe(false);
    expect(clearData).not.toHaveBeenCalled();
    await press("Clear");
    expect(clearData).toHaveBeenCalledWith({ store: "personal", kinds: ["cookies", "cache"] });
  });
});

describe("what Clear will clear", () => {
  it("says it in one plain line before the button, and follows each choice", async () => {
    await show(<ClearDataPanel onClose={() => {}} />);
    const summary = () => root.querySelector('[data-testid="clear-summary"]')?.textContent?.trim();
    expect(summary()).toMatch(/^Clears .* on every site, from /);
    await choose("Last hour");
    await choose("One site");
    expect(summary()).toBe("Type the site to clear.");
    await type("www.example.com");
    expect(summary()).toContain("on example.com, from the last hour.");
    expect(button("Clear")?.getAttribute("aria-describedby")).toBe(root.querySelector('[data-testid="clear-summary"]')?.id);
    await press("Clear");
    expect(root.querySelector('[data-testid="clear-summary"]')).toBeNull();
  });

  it("clearSummary names the kinds in order, the place and the time, or what is missing", () => {
    expect(clearSummary(["storage", "cookies"], "today")).toBe("Clears cookies and sign-ins and site data on every site, from today.");
    expect(clearSummary(["cookies", "cache", "storage"], "all", "example.com")).toBe("Clears cookies and sign-ins, cached files and site data on example.com, from all time.");
    expect(clearSummary([], "hour")).toBe("Tick at least one kind of data to clear.");
    expect(clearSummary(["cache"], "hour", null)).toBe("Type the site to clear.");
  });
});
