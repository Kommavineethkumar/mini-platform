// @vitest-environment happy-dom
// Do Not Disturb with a length (NTF-08): Settings › Notifications offers an hour, this evening, tomorrow or until turned off; while it
// runs, a banner says until when, with Turn off. The top bar's Controls menu offers the same choices. Only Mini's own `dnd.enabled` and
// `dnd.until` core settings are written: nothing new leaves the device.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { TopbarAlerts } from "../settings/TopbarAlerts";
import { applyProactiveSettings, dnd, dndEnds } from "../../state/proactive";
import { dndEndText } from "../../state/proactiveModel";

let root: HTMLDivElement;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const lastSave = () => must(saved.at(-1));
let saved: Record<string, unknown>[];
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const select = () => must(root.querySelector<HTMLSelectElement>('select[aria-label="Do Not Disturb"]'));
const pick = async (v: string) => {
  await act(() => { const s = select(); s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
};

beforeEach(async () => {
  saved = [];
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "proactive").mockResolvedValue({ dnd: false, policy: { allowed: true }, apps: [] } as never);
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s: Record<string, unknown>) => { saved.push(s); return {} as never; });
  applyProactiveSettings({});
  await act(() => { render(h(TopbarAlerts, { toast: vi.fn() }), root); });
  await settle();
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); vi.restoreAllMocks();
  applyProactiveSettings({});
});

describe("Settings › Notifications › Do Not Disturb", () => {
  it("offers the four lengths while off, and no banner", () => {
    expect(select().value).toBe("off");
    const labels = [...select().options].map((o) => o.textContent);
    expect(labels[0]).toBe("Off");
    expect(labels).toContain("For 1 hour");
    expect(labels).toContain("Until tomorrow");
    expect(labels.at(-1)).toBe("Until I turn it off");
    expect(root.querySelector('[data-testid="dnd-banner"]')).toBeNull();
  });

  it("For 1 hour writes an end an hour away, and the banner says until when, with Turn off", async () => {
    const t0 = Date.now();
    await pick("1h");
    const last = lastSave();
    expect(Object.keys(last).sort()).toEqual(["dnd.enabled", "dnd.until"]);
    expect(last["dnd.enabled"]).toBe(false);
    expect(last["dnd.until"] as number).toBeGreaterThanOrEqual(t0 + 3_600_000);
    expect(dnd.value).toBe(true);
    const banner = must(root.querySelector('[data-testid="dnd-banner"]'));
    expect(banner.textContent).toContain(`Do Not Disturb is on ${dndEndText(dndEnds.value, Date.now())}`);
    expect(banner.textContent).toContain("until ");
    expect(select().value).toBe("now");

    const off = must([...banner.querySelectorAll("button")].find((b) => b.textContent === "Turn off"));
    await act(() => { off.click(); });
    await settle();
    expect(saved.at(-1)).toEqual({ "dnd.enabled": false, "dnd.until": null });
    expect(dnd.value).toBe(false);
    expect(root.querySelector('[data-testid="dnd-banner"]')).toBeNull();
  });

  it("Until I turn it off has no end, and says so", async () => {
    await pick("on");
    expect(saved.at(-1)).toEqual({ "dnd.enabled": true, "dnd.until": null });
    expect(root.querySelector('[data-testid="dnd-banner"]')?.textContent).toContain("Do Not Disturb is on until you turn it off");
    await pick("off");
    expect(saved.at(-1)).toEqual({ "dnd.enabled": false, "dnd.until": null });
    expect(dnd.value).toBe(false);
  });

  it("Until tomorrow ends at 8:00 the next morning", async () => {
    await pick("tomorrow");
    const until = lastSave()["dnd.until"] as number;
    const d = new Date(until), n = new Date();
    expect([d.getHours(), d.getMinutes()]).toEqual([8, 0]);
    expect(Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()) / 86_400_000)).toBe(1);
    expect(root.querySelector('[data-testid="dnd-banner"]')?.textContent).toContain("until tomorrow, ");
  });
});
