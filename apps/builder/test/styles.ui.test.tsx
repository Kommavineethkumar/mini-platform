// @vitest-environment happy-dom
// App styles on screen: which one an app is made in, the window that keeps them and what is asked before an app is shared, and the
// place they are read from and written to.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALONE, myBots, OWN_KEY, type PlaceHost, type PlaceNow, readHere, saveHere } from "../src/core/vibe/place";
import { readPlace, STANDARD } from "../src/core/vibe/styles";
import { StylePick, StylesDialog, VibeDialog } from "../src/ui/Styles";

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });
const text = () => document.body.textContent ?? "";
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button, [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio]")].find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
const press = async (label: string) => { const b = button(label); if (!b) throw new Error(`no "${label}" in ${text()}`); act(() => b.click()); await settle(); };
const type = (label: string, value: string) => {
  const l = [...document.querySelectorAll("label")].find((x) => x.textContent?.startsWith(label)), el = (l?.htmlFor ? document.getElementById(l.htmlFor) : l?.querySelector("input, textarea")) as HTMLInputElement | null;
  if (!el) throw new Error(`no field "${label}"`);
  act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const HOUSE = { id: "house", name: "House style", look: { accent: "#0e7490" as const }, rules: ["Say technician, not user"] };
const place = (values: object) => readPlace(values);
const admin = (values: object, up: object = {}): PlaceNow => ({ place: place({ ...up, ...values }), levels: [{ level: "workspace", can: true, place: place(values), has: { first: "defaultStyle" in values, check: "vibeCheck" in values } }] });
const dialog = async (now: PlaceNow, over: Partial<Parameters<typeof StylesDialog>[0]> = {}) => {
  const onSave = vi.fn(async () => {});
  await act(async () => { render(<StylesDialog now={now} names={{ org: "Acme", workspace: "Sales" }} onSave={onSave} bots={async () => []} onClose={() => {}} {...over} />, root); });
  await settle();
  return onSave;
};

describe("the style of an app", () => {
  it("says which one it is, and another is one press away. Mini's own are offered where the place starts with one", async () => {
    const onPick = vi.fn();
    act(() => render(<StylePick now={admin({ styles: { items: [HOUSE] } })} value={readPlace({ styles: { items: [HOUSE] } }).styles[0]} onPick={onPick} onManage={() => {}} />, root));
    await press("Style: House style");
    expect(text()).toContain("Mini standard"); expect(text()).not.toContain("Friendly");
    const mini = [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((m) => m.textContent?.startsWith("Mini standard"));
    act(() => mini?.click());
    expect(onPick).toHaveBeenCalledExactlyOnceWith(STANDARD);
  });
});

describe("the window", () => {
  it("adds a style with its rules", async () => {
    const onSave = await dialog(admin({}));
    expect(text()).toContain("Styles for Sales");
    await press("New style");
    type("Name", "House style"); type("Rules, one on each line", "Say technician, not user\n\nsay technician, not user\nOne main button");
    await press("Add style");
    expect(onSave).toHaveBeenCalledExactlyOnceWith("workspace", { styles: [expect.objectContaining({ id: "house-style", name: "House style", rules: ["Say technician, not user", "One main button"] })], first: "house-style" });
  });

  it("a removed style can be brought back, and people no longer start in it", async () => {
    const onSave = await dialog(admin({ styles: { items: [HOUSE] }, defaultStyle: "house" }));
    await press("Remove the style House style");
    expect(onSave).toHaveBeenLastCalledWith("workspace", { styles: [], first: null });
    expect(text()).toContain("Apps made in it keep their look.");
    await press("Undo");
    expect(onSave).toHaveBeenLastCalledWith("workspace", { styles: expect.arrayContaining([expect.objectContaining({ id: "house" })]) });
  });

  it("somebody who may not change them reads them, and what is asked", async () => {
    const values = { styles: { items: [{ ...HOUSE, from: "workspace" }] }, vibeCheck: { mode: "bot", bot: "bot:u/1", botName: "Taste bot", whenClear: "publish" } };
    await dialog({ place: place(values), levels: [{ level: "workspace", can: false, place: place(values), has: { first: false, check: true } }] });
    expect(text()).toContain("Say technician, not user");
    expect(text()).toContain("Taste bot runs the check and shares what is clear");
    expect(button("New style")).toBeUndefined(); expect(text()).toContain("An admin of this place can change these.");
  });

  it("without a Portal in reach nothing can be changed, and it says why", async () => {
    await dialog({ place: place({}), levels: [], stale: true });
    expect(text()).toContain("can't be reached"); expect(button("New style")).toBeUndefined();
  });

  it("a bot that is given the check has it at once, with an admin's yes after it until that is changed", async () => {
    const onSave = await dialog(admin({}), { bots: async () => [{ address: "bot:u1/a", name: "Taste bot" }] });
    act(() => { const s = [...document.querySelectorAll("select")].find((x) => x.textContent?.includes("A bot runs the check")) as HTMLSelectElement; s.value = "bot"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(onSave).toHaveBeenCalledExactlyOnceWith("workspace", { check: { mode: "bot", bot: "bot:u1/a", botName: "Taste bot", whenClear: "wait" } });
  });

  it("an admin lets only apps that pass be shared, whoever looks", async () => {
    const box = () => [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith("Only apps that pass can be shared"))?.querySelector("input");
    let onSave = await dialog(admin({}));
    expect(box()).toBeUndefined(); // nothing is asked, so there is nothing to pass
    act(() => render(null, root));
    onSave = await dialog(admin({ vibeCheck: { mode: "maker" } }));
    act(() => box()?.click()); await settle();
    expect(onSave).toHaveBeenLastCalledWith("workspace", { check: { mode: "maker", mustPass: true } });
    act(() => render(null, root));
    onSave = await dialog(admin({ vibeCheck: { mode: "admin", mustPass: true } }));
    expect(box()?.checked).toBe(true);
    act(() => box()?.click()); await settle();
    expect(onSave).toHaveBeenLastCalledWith("workspace", { check: { mode: "admin" } });
  });

  it("with no bot that takes work nothing is saved, and it says what to do", async () => {
    const onSave = await dialog(admin({}));
    act(() => { const s = [...document.querySelectorAll("select")].find((x) => x.textContent?.includes("A bot runs the check")) as HTMLSelectElement; s.value = "bot"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(onSave).not.toHaveBeenCalled(); expect(text()).toContain("Can take work");
  });

  it("a save that fails says so", async () => {
    const now = admin({ styles: { items: [HOUSE] } });
    await dialog(now, { onSave: async () => { throw new Error("Only an admin can change these."); } });
    await press("Remove the style House style");
    expect(text()).toContain("Only an admin can change these.");
    expect(text()).not.toContain("Undo");
  });

  it("somebody alone keeps styles, and is asked nothing about sharing", async () => {
    await dialog(ALONE, { names: {} });
    expect(text()).toContain("Your styles"); expect(text()).not.toContain("Before an app is shared");
  });
});

it("a check shows that it runs, then what it found, and offers the fix", async () => {
  const onFix = vi.fn(), props = { name: "Rota", style: STANDARD, onAgain: () => {}, onClose: () => {} };
  act(() => render(<VibeDialog {...props} result={null} />, root));
  expect(text()).toContain("Reading the app…");
  act(() => render(<VibeDialog {...props} onFix={onFix} result={{ verdict: "look", style: STANDARD, items: [{ rule: "Say it plainly", state: "off", why: "It says Submit.", by: "model" }] }} />, root));
  expect(text()).toContain("It says Submit.");
  await press("Fix it");
  expect(onFix).toHaveBeenCalledOnce();
});

describe("where they are kept", () => {
  const kv = () => { const m = new Map<string, unknown>(); return { m, get: async (k: string) => m.get(k) ?? null, set: async (k: string, v: unknown) => { m.set(k, v); } }; };
  const at = { account: "acc", org: "o1", workspace: "w1", project: "p1" };

  it("alone they stay on this device, with no check", async () => {
    const store = kv(), host: PlaceHost = { where: () => null, request: async () => { throw new Error("no"); }, kv: store };
    await saveHere(host, "own", { styles: [HOUSE], first: "house" });
    expect(store.m.has(OWN_KEY)).toBe(true);
    const now = await readHere(host);
    expect(now.place.styles.map((s) => s.name)).toEqual(["House style"]); expect(now.place.first).toBe("house"); expect(now.place.check.mode).toBe("off");
  });

  it("in a team they are the place's settings, each level by itself", async () => {
    const request = vi.fn(async (_m: string, _p: string, _b?: unknown): Promise<unknown> => ({
      values: { styles: { items: [HOUSE] }, vibeCheck: { mode: "admin" } }, layers: { org: { vibeCheck: { mode: "admin" } }, workspace: { styles: { items: [HOUSE] } }, project: {} },
      can: { org: false, workspace: true, project: true }, sources: { vibeCheck: "org" },
    }));
    const host: PlaceHost = { where: () => at, request, kv: kv() }, now = await readHere(host);
    expect(now.levels.map((l) => [l.level, l.can])).toEqual([["project", true], ["workspace", true], ["org", false]]);
    expect(now.checkFrom).toBe("org");
    await saveHere(host, "workspace", { check: { mode: "maker" } });
    expect(request).toHaveBeenLastCalledWith("PUT", "/api/v1/portal/acc/workspaces/w1/apps/dev.mini.builder/config", { values: { vibeCheck: { mode: "maker" } } });
  });

  it("offline an app is still made in the style this device read last, and nothing can be changed", async () => {
    const host: PlaceHost = { where: () => at, kv: kv(), request: async (_m, p) => { if (p.includes("org-config")) return { values: { styles: { items: [HOUSE] }, defaultStyle: "house" } }; throw new Error("offline"); } };
    const now = await readHere(host);
    expect(now.stale).toBe(true); expect(now.levels).toEqual([]); expect(now.place.first).toBe("house");
  });

  it("only the person's own bots can be given the check", async () => {
    const host: PlaceHost = { where: () => at, kv: kv(), request: async (_m, p) => (p.endsWith("/me") ? { user: { id: "u1" } } : { bots: [{ address: "bot:u1/a", name: "Mine", workspaceId: "w1" }, { address: "bot:u1/c", name: "Elsewhere", workspaceId: "w2" }, { address: "bot:u2/b", name: "Theirs" }] }) };
    expect(await myBots(host)).toEqual([{ address: "bot:u1/a", name: "Mine" }]);
  });
});
