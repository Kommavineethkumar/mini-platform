// @vitest-environment happy-dom
// Settings › General › Profiles: making one, switching in one press, what has changed since, undo, and the rows in the command bar.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import * as MINI from "@mini/types/appIds";
import { api } from "../../api/client";
import { profilePaletteCommands, runProfileCommand } from "../../frame/profileCommands";
import { copyName, parseProfiles, PROFILES_KEY, settingsProfiles, type Profiles } from "../../state/settingsProfiles";
import { apps, toasts } from "../../state/store";
import { must } from "../../testSupport";
import { ProfileRows } from "./ProfileRows";
import { switchTo, undoSwitch } from "./profilesRun";
import { lastBrought } from "./settingsMove";

let root: HTMLElement, core: Record<string, unknown>, perApp: Record<string, Record<string, unknown>>;
const app = (id: string, name: string, settings: unknown[]) => ({ id, version: "1", enabled: true, manifest: { id, name, version: "1", settings } });
const APPS = [
  app(MINI.browser, "Browser", [{ key: "homePage", title: "Home page", type: "string", default: "" }, { key: "searchEngine", title: "Search engine", type: "enum", options: ["google", "bing"], default: "google" }, { key: "looks", title: "Show what changed", type: "boolean", default: true, description: "Keeps pages. Turning it off deletes that text." }]),
  app(MINI.agent, "Agent", [{ key: "hooks", title: "Hooks", type: "string", default: "" }, { key: "lookWidth", title: "Look: Conversation width", type: "enum", options: ["regular", "wide"], default: "regular" }]),
];
const settle = () => act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
const button = (words: string) => must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words || b.getAttribute("aria-label") === words));
const press = async (words: string) => { act(() => button(words).click()); await settle(); await settle(); };
const type = async (v: string) => { const i = must(document.querySelector<HTMLInputElement>('[role="dialog"] input[type="text"], [role="dialog"] input:not([type])')); act(() => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const tick = async (label: string) => { const l = must([...document.querySelectorAll('[role="dialog"] label')].find((x) => x.textContent === label)); act(() => must(l.querySelector("input")).click()); await settle(); };
const kept = () => parseProfiles(core[PROFILES_KEY]);
const names = () => kept().list.map((p) => p.name);
const menu = async (of: string, item: string) => { await press(`More for ${of}`); act(() => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === item)).click()); await settle(); await settle(); };
const undoToast = async () => { act(() => must(toasts.peek().at(-1)).onAction?.()); await settle(); await settle(); };
const profile = (id: string, name: string, settings: Record<string, unknown>) => ({ id, name, settings: Object.entries(settings).map(([key, value]) => ({ id: `app/${MINI.browser}/${key}`, title: key, value })) });
const start = async (p: unknown) => { core[PROFILES_KEY] = p; settingsProfiles.value = parseProfiles(p); act(() => render(h(ProfileRows, { onChanged }), root)); await settle(); await settle(); };
const onChanged = vi.fn();

beforeEach(() => {
  localStorage.clear(); toasts.value = [];
  root = document.body.appendChild(document.createElement("div"));
  core = {}; perApp = { [MINI.browser]: { homePage: "https://home.example/" }, [MINI.agent]: { hooks: "run me" } };
  apps.value = APPS as never;
  vi.spyOn(api, "apps").mockResolvedValue(APPS as never);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
  vi.spyOn(api, "saveCoreSettings").mockImplementation((async (p: Record<string, unknown>) => Object.assign(core, structuredClone(p))) as never);
  vi.spyOn(api, "settings").mockImplementation((async (id: string) => ({ ...perApp[id] })) as never);
  vi.spyOn(api, "saveSettings").mockImplementation((async (id: string, p: Record<string, unknown>) => Object.assign(must(perApp[id]), p)) as never);
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; settingsProfiles.value = { list: [] }; vi.restoreAllMocks(); });

it("keeps the ticked parts under a name, with nothing one press should not change", async () => {
  await start(undefined);
  await press("New profile");
  await type("Work"); await tick("Browser");
  await press(must([...document.querySelectorAll("button")].find((b) => /^Keep \d/.test(b.textContent ?? ""))).textContent ?? "");
  const ids = must(kept().list[0]).settings.map((s) => s.id);
  expect(names()).toEqual(["Work"]);
  expect(ids).toContain(`app/${MINI.browser}/homePage`);
  expect(ids).toContain("mini/command:toggleTheme");
  for (const no of ["looks", "hooks", "quicklinks", "clipboard", "pick-up", "lab/tape"]) expect(ids.some((i) => i.includes(no)), no).toBe(false);
  expect(root.textContent).toContain("On");
});

it("switches in one press, says what has changed since, and undoes it with the one that was on", async () => {
  await start({ list: [profile("w", "Work", { homePage: "https://home.example/" }), profile("e", "Evening", { homePage: "https://film.example/", searchEngine: "bing" })], on: "w" });
  expect(root.textContent).toContain("2 settings would change.");
  await press("Switch to Evening");
  expect(perApp[MINI.browser]).toMatchObject({ homePage: "https://film.example/", searchEngine: "bing" });
  expect(kept().on).toBe("e");
  must(perApp[MINI.browser]).searchEngine = "google";
  await act(async () => { render(null, root); }); await start(core[PROFILES_KEY]);
  expect(root.textContent).toContain("On, with changes");
  expect(root.textContent).toContain("1 setting changed since you switched.");
  await press("Undo");
  expect(perApp[MINI.browser]).toMatchObject({ homePage: "https://home.example/", searchEngine: "google" });
  expect(kept().on).toBe("w");
  expect(lastBrought()).toBeUndefined();
});

it("keeps what changed in the profile, or puts back what is ticked", async () => {
  await start({ list: [profile("w", "Work", { homePage: "https://a.example/", searchEngine: "bing" })], on: "w" });
  await press("See what changed since Work");
  await tick(must([...document.querySelectorAll('[role="dialog"] label')].find((x) => x.textContent?.startsWith("Home page"))).textContent ?? "");
  await press("Put back 1 setting");
  expect(perApp[MINI.browser]).toMatchObject({ homePage: "https://home.example/", searchEngine: "bing" });
  await menu("Work", "Update to my settings now");
  expect(kept().list[0]?.settings[0]?.value).toBe("https://home.example/");
  await undoToast();
  expect(kept().list[0]?.settings[0]?.value).toBe("https://a.example/");
});

it("renames, copies and removes, each with Undo, and leaves the settings alone", async () => {
  const two = { list: [profile("w", "Work", { homePage: "x" }), profile("e", "Evening", { homePage: "y" })], on: "w" };
  await start(two);
  await menu("Work", "Copy"); expect(names()).toEqual(["Work", "Work copy", "Evening"]);
  await undoToast(); expect(names()).toEqual(["Work", "Evening"]);
  await menu("Work", "Rename"); await type("evening"); expect(button("Rename").disabled).toBe(true);
  await type("Office"); await press("Rename"); expect(names()).toEqual(["Office", "Evening"]);
  await undoToast(); expect(names()).toEqual(["Work", "Evening"]);
  await menu("Work", "Remove"); expect(kept()).toMatchObject({ list: [{ id: "e" }] }); expect(kept().on).toBeUndefined();
  await undoToast(); expect(kept()).toEqual(parseProfiles(two));
  expect(api.saveSettings).not.toHaveBeenCalled();
});

it("has each one in the command bar, by its name", async () => {
  await start({ list: [profile("w", "Work", { homePage: "https://w.example/" }), profile("e", "Evening", { homePage: "https://e.example/" })], on: "w" });
  const rows = profilePaletteCommands();
  expect(rows.filter((r) => r.available()).map((r) => r.title)).toEqual(["Switch to Work", "Switch to Evening", "Next settings profile", "New settings profile…"]);
  expect(runProfileCommand(must(rows[2]).name)).toBe(true);
  await vi.waitFor(() => expect(kept().on).toBe("e"));
  expect(perApp[MINI.browser]?.homePage).toBe("https://e.example/");
  expect(runProfileCommand("settingsprofile:gone")).toBe(false);
});

it("sets nothing a profile should not hold, even when one was stored with it", async () => {
  const odd: Profiles = parseProfiles({ list: [{ id: "o", name: "Odd", settings: [{ id: `app/${MINI.agent}/hooks`, title: "Hooks", value: "x" }, { id: `app/${MINI.browser}/looks`, title: "L", value: false }, { id: "lab/tape", title: "P", value: true }, { id: `app/${MINI.browser}/searchEngine`, title: "S", value: "nope" }] }, { id: 4 }, null] });
  core[PROFILES_KEY] = odd;
  expect(odd.list).toHaveLength(1);
  const r = await switchTo(must(odd.list[0]));
  expect(r).toMatchObject({ done: 0, failed: [] });
  expect(api.saveSettings).not.toHaveBeenCalled();
  expect((await undoSwitch()).done).toBe(0);
});

it("names a copy so that it stays short and its own", () => {
  const list = [{ id: "1", name: "Work", settings: [] }, { id: "2", name: "Work copy", settings: [] }];
  expect(copyName("Work", list)).toBe("Work copy 2");
  expect(copyName("x".repeat(40), []).length).toBeLessThanOrEqual(40);
});
