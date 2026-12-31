// @vitest-environment happy-dom
// Settings › General › Take your settings with you: saving, the look before anything changes, bringing back, and Undo.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import * as MINI from "@mini/types/appIds";
import { api } from "../../api/client";
import { region } from "../../state/region";
import { apps } from "../../state/store";
import { must } from "../../testSupport";
import { writeSettings, type FileSetting } from "./settingsFile";
import { SettingsFileRows } from "./SettingsFileRows";
import { gatherSettings, lastBrought } from "./settingsMove";

const saved = vi.hoisted(() => ({ files: [] as { name: string; text: string }[] }));
vi.mock("./slowMomentLive", async (real) => ({ ...(await real<typeof import("./slowMomentLive")>()), downloadText: (name: string, text: string) => { saved.files.push({ name, text }); } }));

let root: HTMLElement, core: Record<string, unknown>, perApp: Record<string, Record<string, unknown>>;
const toast = vi.fn(), onChanged = vi.fn();
const app = (id: string, name: string, settings: unknown[]) => ({ id, version: "1", enabled: true, manifest: { id, name, version: "1", settings } });
const APPS = [
  app(MINI.browser, "Browser", [{ key: "homePage", title: "Home page", type: "string", default: "" }, { key: "searchEngine", title: "Search engine", type: "enum", options: ["google", "bing"], default: "google" }, { key: "looks", title: "Show what changed", type: "boolean", default: true, description: "Keeps pages. Turning it off deletes that text." }, { key: "customSearchUrl", title: "Custom search address", type: "string", default: "" }]),
  app(MINI.agent, "Agent", [{ key: "lookWidth", title: "Look: Conversation width", type: "enum", options: ["regular", "wide"], default: "regular" }, { key: "hooks", title: "Hooks", type: "string", default: "" }, { key: "defaultMode", title: "New chats start with", type: "enum", options: ["ask", "full"], default: "ask" }]),
];
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
const button = (words: string | RegExp) => must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (typeof words === "string" ? b.textContent === words : words.test(b.textContent ?? ""))));
const press = async (words: string | RegExp) => { act(() => button(words).click()); await settle(); await settle(); };
const give = async (text: string, name = "s.json") => {
  const input = must(document.querySelector<HTMLInputElement>('input[type="file"]'));
  Object.defineProperty(input, "files", { configurable: true, value: [new File([text], name)] });
  act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle(); await settle();
};
const S = (id: string, value: FileSetting["value"], title = id): FileSetting => ({ id, part: "P", title, value });
const file = (...list: FileSetting[]) => writeSettings(list, "Mini 1", new Date("2026-12-20T09:00:00Z"));
const dialog = () => must(document.querySelector('[role="dialog"]')).textContent ?? "";

beforeEach(() => {
  localStorage.clear(); saved.files.length = 0;
  root = document.body.appendChild(document.createElement("div"));
  core = {}; perApp = { [MINI.browser]: { homePage: "https://home.example/", customSearchUrl: "https://kagi.com/search?token=abcdef&q=%s" }, [MINI.agent]: { hooks: "run me" } };
  apps.value = APPS as never;
  vi.spyOn(api, "apps").mockResolvedValue(APPS as never);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
  vi.spyOn(api, "saveCoreSettings").mockImplementation((async (p: Record<string, unknown>) => Object.assign(core, p)) as never);
  vi.spyOn(api, "settings").mockImplementation((async (id: string) => ({ ...perApp[id] })) as never);
  vi.spyOn(api, "saveSettings").mockImplementation((async (id: string, p: Record<string, unknown>) => Object.assign(must(perApp[id]), p)) as never);
  act(() => render(h(SettingsFileRows, { toast, onChanged }), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; vi.restoreAllMocks(); toast.mockClear(); onChanged.mockClear(); });

it("saves what is chosen, with no keys and nothing about what the agent may do, and says so", async () => {
  await press("Save to a file");
  expect(dialog()).toContain("No passwords or keys.");
  expect(dialog()).toContain("Custom search address (Browser)");
  await press("Save the file");
  const { name, text } = must(saved.files[0]);
  expect(name).toMatch(/^mini-settings-\d{4}-\d\d-\d\d\.json$/);
  expect(text).toContain("https://home.example/");
  expect(text).toContain("lookWidth");
  for (const no of ["kagi", "abcdef", "run me", "hooks", "defaultMode"]) expect(text, no).not.toContain(no);
});

it("changes nothing until the person says so, then sets only what is ticked, and undoes it", async () => {
  await press("Choose a file");
  await give(file(S(`app/${MINI.browser}/homePage`, "https://new.example/"), S(`app/${MINI.browser}/searchEngine`, "bing"), S(`app/${MINI.agent}/hooks`, "rm -rf", "Hooks"), S("app/dev.mini.gone/x", 1, "Of an app that is gone"), S(`app/${MINI.agent}/lookWidth`, "sideways")));
  expect(dialog()).toContain("2 settings would change here");
  expect(dialog()).toContain("https://home.example/");
  expect(dialog()).toContain("3 settings cannot come back here");
  expect(api.saveSettings).not.toHaveBeenCalled();
  const box = must([...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith("Search engine"))?.querySelector<HTMLInputElement>("input"));
  act(() => box.click()); await settle();
  await press("Bring back 1 setting");
  expect(perApp[MINI.browser]).toMatchObject({ homePage: "https://new.example/" });
  expect(perApp[MINI.browser]?.searchEngine).toBeUndefined();
  expect(perApp[MINI.agent]).toEqual({ hooks: "run me" });
  expect(lastBrought()?.changes).toHaveLength(1);
  await press("Undo");
  expect(perApp[MINI.browser]?.homePage).toBe("https://home.example/");
  expect(lastBrought()).toBeUndefined();
});

it("keeps Undo for later, and leaves alone what was changed in between", async () => {
  await press("Choose a file");
  await give(file(S(`app/${MINI.browser}/homePage`, "https://new.example/"), S(`app/${MINI.browser}/searchEngine`, "bing")));
  await press("Bring back 2 settings"); await press("Done");
  expect(root.textContent).toContain("Brought back from a file");
  must(perApp[MINI.browser]).homePage = "https://mine.example/";
  await press("Undo");
  expect(perApp[MINI.browser]).toMatchObject({ homePage: "https://mine.example/", searchEngine: "google" });
  expect(toast).toHaveBeenLastCalledWith("1 setting is as before. 1 setting you changed since then stayed.");
});

it("ticks nothing in a changed file, nor a lab that asks for its own yes, and says no to other files", async () => {
  await press("Choose a file");
  await give(file(S("lab/pair", true), S("lab/tape", true)));
  expect(button(/^Bring back/).textContent).toBe("Bring back 1 setting");
  await give(file(S("lab/pair", true)).replace("true", "true "));
  expect(button(/^Bring back/).textContent).toBe("Bring back 1 setting"); // spaces are not a change
  await give(file(S(`app/${MINI.browser}/homePage`, "https://new.example/")).replace("new.example", "bad.example"));
  expect(dialog()).toContain("changed or damaged");
  expect(button(/^Bring back/).disabled).toBe(true);
  await give("x", "all.minibackup");
  expect(dialog()).toContain("This is a full backup");
  await give(file(S("lab/pair", true)).slice(0, -60));
  expect(dialog()).toContain("damaged");
  expect(button(/^Bring back/).disabled).toBe(true);
});

it("never ticks what would delete something here, and says what goes", async () => {
  await press("Choose a file");
  await give(file(S("mini/command:setting.pick-up", "off"), S(`app/${MINI.browser}/looks`, false), S(`app/${MINI.browser}/homePage`, "https://new.example/")));
  expect(button(/^Bring back/).textContent).toBe("Bring back 1 setting");
  for (const b of document.querySelectorAll<HTMLButtonElement>('.sfile-more[aria-expanded="false"]')) act(() => b.click());
  expect(dialog()).toContain("empties the list of what you opened. Undo cannot bring that back.");
  expect(dialog()).toContain("Turning it off deletes what it kept here.");
});

it("takes only values a setting can have, for every setting there is", async () => {
  const { here } = await gatherSettings();
  expect(here.size).toBeGreaterThan(100);
  for (const s of here.values()) {
    expect(s.takes(s.value), s.id).toBe(true);
    for (const v of [{ a: 1 }, "no such thing", -5]) if (!/homePage|customSearch|more\//.test(s.id)) expect(s.takes(v), `${s.id} ${JSON.stringify(v)}`).toBe(false);
  }
});

it("brings a country to a Mini that has none yet, and Undo takes it off again", async () => {
  region.value = null;
  expect((await gatherSettings()).here.has("more/region")).toBe(false); // nothing to save
  await press("Choose a file");
  await give(file(S("more/region", { country: "DE", clock: 24 }, "Country")));
  expect(dialog()).toContain("This computer’s own");
  await press("Bring back 1 setting");
  expect(core["general.region"]).toEqual({ country: "DE", clock: 24 });
  expect(region.value).toEqual({ country: "DE", clock: 24 });
  await press("Undo");
  expect(core["general.region"]).toBeNull();
  expect(region.value).toBeNull();
});
