// @vitest-environment happy-dom
// Settings › Notifications › Notifications from each app: six apps, then the rest on a press; with many apps a find field and On and Off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { apps } from "../../state/store";
import { must } from "../../testSupport";
import { Notifications } from "./Notifications";

let root: HTMLElement;
let choices: Record<string, { enabled?: boolean }>;
const NAMES = ["Board", "Browser", "Canvas", "Editor", "Files", "Library", "Mail", "Notes", "Portal", "Schedule", "Tasks", "Vault"];
const install = (n: number) => { apps.value = NAMES.slice(0, n).map((name) => ({ manifest: { id: `dev.mini.${name.toLowerCase()}`, name, category: "work" } })) as never; };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const mount = async () => { act(() => render(h(Notifications, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root)); await settle(); };
const card = () => must(root.querySelector<HTMLElement>('[data-setting="notification-apps"]'), "the apps");
const names = () => [...card().querySelectorAll(".set-app-row .ti")].map((t) => t.textContent);
const button = (text: string) => [...card().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
const press = async (el: HTMLElement | null | undefined, what: string) => { act(() => must(el, what).click()); await settle(); };
const chips = () => [...card().querySelectorAll('[role="group"][aria-label="Show"] button')].map((b) => b.textContent);
const type = (v: string) => act(() => { const i = must(card().querySelector<HTMLInputElement>('input[placeholder="Find an app"]'), "the field"); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });

beforeEach(() => {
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
