// @vitest-environment happy-dom
// Settings › Notifications › What each app may show: six apps, then the rest on a press; with many apps a find field and On and Off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { apps } from "../../state/store";
import { must } from "../../testSupport";
import { Notifications } from "./Notifications";

let root: HTMLElement;
const toast = vi.fn();
let choices: Record<string, { enabled?: boolean }>;
const NAMES = ["Board", "Browser", "Canvas", "Editor", "Files", "Library", "Mail", "Notes", "Portal", "Schedule", "Tasks", "Vault"];
const install = (n: number) => { apps.value = NAMES.slice(0, n).map((name) => ({ manifest: { id: `dev.mini.${name.toLowerCase()}`, name, category: "work" } })) as never; };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const mount = async () => { act(() => render(h(Notifications, { navigate: vi.fn(), openApp: vi.fn(), toast }), root)); await settle(); };
const card = () => must(root.querySelector<HTMLElement>('[data-setting="notification-apps"]'), "the apps");
const names = () => [...card().querySelectorAll(".set-app-row .ti")].map((t) => t.textContent);
const button = (text: string) => [...card().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
const press = async (el: HTMLElement | null | undefined, what: string) => { act(() => must(el, what).click()); await settle(); };
const offers = async () => {
  const open = button("Change all…");
  if (!open) return [];
  await press(open, "Change all…");
  const rows = [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent);
  act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await settle();
  return rows;
};
const change = async (name: string) => {
  await press(button("Change all…"), "Change all…");
  await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === name), name);
};
const OFF = "Turn notifications off", ON = "Turn notifications on";
const chips = () => [...card().querySelectorAll('[role="group"][aria-label="Show"] button')].map((b) => b.textContent);
const type = (v: string) => act(() => { const i = must(card().querySelector<HTMLInputElement>('input[placeholder="Find an app"]'), "the field"); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });

beforeEach(() => {
  toast.mockClear();
  choices = { "dev.mini.vault": { enabled: false }, "dev.mini.board": { enabled: false } };
  vi.spyOn(api, "notifications").mockImplementation(async () => ({ supported: true, enabled: true, details: false, detailsLocked: false, dndMirror: true, apps: choices, platform: null }) as never);
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (p) => { choices = (p as Record<string, typeof choices>)["notifications.apps"] ?? choices; return {} as never; });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; vi.restoreAllMocks(); });

it("a few apps are only their rows", async () => {
  install(6); await mount();
  expect(names()).toHaveLength(6);
  expect(card().querySelector("input[placeholder]")).toBeNull();
  expect([...card().querySelectorAll("button")].some((b) => b.textContent?.startsWith("Show"))).toBe(false);
});

it("shows six, then all of them with the keyboard on the first new one, and fewer again", async () => {
  install(12); await mount();
  expect(names()).toEqual(NAMES.slice(0, 6));
  await press(button("Show all 12"), "Show all 12");
  expect(names()).toEqual(NAMES);
  expect(document.activeElement?.closest(".set-app-row")?.textContent).toContain("Mail");
  await press(button("Show fewer"), "Show fewer");
  expect(names()).toHaveLength(6);
});

it("finds an app by name, says how many match, and offers all of them when none does", async () => {
  install(12); await mount();
  type("va");
  expect(names()).toEqual(["Canvas", "Vault"]);
  expect(card().querySelector('[role="status"]')?.textContent).toBe("2 of 12 apps match");
  type("zzz");
  expect(card().textContent).toContain("No app matches “zzz”");
  await press(button("Show all apps"), "Show all apps");
  expect(names()).toHaveLength(6);
});

it("On and Off carry their counts, and an app switched on under Off stays there until the next press", async () => {
  install(12); await mount();
  expect(chips()).toEqual(["All12", "On10", "Off2"]);
  await press([...card().querySelectorAll<HTMLElement>('[aria-label="Show"] button')][2], "Off");
  expect(names()).toEqual(["Board", "Vault"]);
  await press(card().querySelector<HTMLElement>('[aria-label="Notifications from Vault"]'), "Vault's switch");
  expect(chips()).toEqual(["All12", "On11", "Off1"]);
  expect(names()).toEqual(["Board", "Vault"]);
  await press([...card().querySelectorAll<HTMLElement>('[aria-label="Show"] button')][2], "Off again");
  expect(names()).toEqual(["Board"]);
});

it("turns off all the apps a search shows, and Undo puts back only those", async () => {
  install(12); await mount();
  type("a");
  expect(names()).toEqual(["Board", "Canvas", "Library", "Mail", "Portal", "Tasks"]);
  await change(OFF);
  const isOff = () => Object.keys(choices).filter((id) => choices[id]?.enabled === false).map((id) => id.replace("dev.mini.", "")).sort();
  expect(isOff()).toEqual(["board", "canvas", "library", "mail", "portal", "tasks", "vault"]);
  expect(toast).toHaveBeenCalledWith("Notifications from 5 apps are off.", expect.objectContaining({ label: "Undo" }));
  expect(await offers()).toEqual([ON]);
  // Changed since, by hand: Undo leaves it.
  choices = { ...choices, "dev.mini.notes": { enabled: false } };
  act(() => must(toast.mock.calls.at(-1)?.[1], "the Undo").run()); await settle();
  expect(isOff()).toEqual(["board", "notes", "vault"]);
});

it("offers only On under Off, for the rows behind Show all too, and says when it could not", async () => {
  install(12); await mount();
  await press([...card().querySelectorAll<HTMLElement>('[aria-label="Show"] button')][2], "Off");
  expect(await offers()).toEqual([ON]);
  vi.mocked(api.saveCoreSettings).mockRejectedValueOnce(new Error("Settings are read-only right now."));
  await change(ON);
  expect(toast).not.toHaveBeenCalled();
  expect(root.textContent).toContain("Settings are read-only right now.");
  await change(ON);
  expect(chips()).toEqual(["All12", "On12", "Off0"]);
});

it("an app is one row with two switches; its details and single alerts open under it", async () => {
  vi.spyOn(api, "proactive").mockResolvedValue({ dnd: false, policy: { allowed: true }, apps: [{ appId: "dev.mini.canvas", name: "Canvas", consent: true, muted: false, live: 0, urgent: { builtIn: true, allowed: true }, dropped: {},
    activities: [{ id: "session-done", title: "", priority: "normal", triggers: [{ id: "t", key: "session-done/t", on: "x", minIntervalSec: 60, off: false }] }] }] } as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  install(6); await mount();
  await vi.waitFor(() => must(card().querySelector('[aria-label="Alerts from Canvas"]'), "Canvas's alerts"));
  const row = (name: string) => must([...card().querySelectorAll<HTMLElement>("[data-app]")].find((r) => r.querySelector(".ti")?.textContent === name), name);
  const switches = (name: string) => [...row(name).querySelectorAll('[role="switch"]')].map((t) => t.getAttribute("aria-label"));
  expect(names()).toHaveLength(6);
  expect(switches("Canvas")).toEqual(["Alerts from Canvas", "Notifications from Canvas"]);
  expect(switches("Board")).toEqual(["Notifications from Board"]);
  const more = must(row("Canvas").querySelector<HTMLElement>('[aria-label="More for Canvas"]'), "the way to more");
  expect(more.getAttribute("aria-expanded")).toBe("false");
  await press(more, "more");
  expect(more.getAttribute("aria-expanded")).toBe("true");
  expect(switches("Canvas")).toEqual(["Alerts from Canvas", "Notifications from Canvas", "Live activities from Canvas", "Details for Canvas", "Session done: t"]);
  await press(row("Canvas").querySelector<HTMLElement>('[aria-label="Details for Canvas"]'), "details");
  expect(choices["dev.mini.canvas"]).toEqual({ details: true });
  expect(card().querySelector('[data-setting="topbar-alerts"]')).not.toBeNull();
});

it("Do Not Disturb comes first, and the example says what Show details changes", async () => {
  install(2);
  let details = false;
  vi.mocked(api.notifications).mockImplementation(async () => ({ supported: true, enabled: true, details, detailsLocked: false, dndMirror: true, apps: choices, platform: null }) as never);
  await mount();
  expect(root.querySelector("[data-setting]")?.getAttribute("data-setting")).toBe("dnd-group");
  expect([...root.querySelectorAll('[data-setting="dnd-group"] .set-row')].map((r) => r.getAttribute("data-setting"))).toEqual(["dnd", "follow-dnd"]);
  const example = () => must(root.querySelector('[data-testid="notification-example"]'), "the example").textContent;
  expect(example()).toContain("1 approval waiting");
  details = true;
  await press(root.querySelector<HTMLElement>('[aria-label="Show details"]'), "Show details");
  expect(example()).toContain("Packing list");
});
