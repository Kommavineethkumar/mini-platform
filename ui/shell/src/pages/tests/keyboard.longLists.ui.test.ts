// @vitest-environment happy-dom
// Long lists on the shell's own pages with the keyboard alone: one Tab stop once they are long, the arrows, Home and End between the
// rows, and the keyboard on a neighbour when a row goes. A short list keeps its stops, as the settings around it do.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { Button, Toggle } from "@mini/kit";

vi.mock("../../frame/commandsLoader", () => {
  const names = Array.from({ length: 12 }, (_, i) => `do${i}`);
  return {
    runCommandSoon: () => true,
    loadCommands: async () => ({ PALETTE_COMMANDS: names.map((name, i) => ({ name, title: `Do ${String(i).padStart(2, "0")}`, sub: "", keywords: [] })), COMMANDS: Object.fromEntries([...names, "togglePalette"].map((n) => [n, () => {}])) }),
  };
});

import { api } from "../../api/client";
import { apps } from "../../state/store";
import { must } from "../../testSupport";
import { Page } from "../common/ui";
import { Licences } from "../settings/About";
import { AcpRegistry } from "../settings/AcpRegistry";
import { LongList } from "../settings/LongList";
import { ProviderModelsDialog } from "../settings/ProviderModelsDialog";
import { focusSetting } from "../settings/SettingsUi";
import { Shortcuts } from "../settings/Shortcuts";
import { UpdatesList } from "../library/UpdatesList";
import { RemindersPage } from "../reminders";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.replaceChildren(); vi.restoreAllMocks(); });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const show = async (child: ComponentChildren) => { act(() => render(h(Page, null, child), root)); await settle(); };
const label = (b: Element | null) => b?.getAttribute("aria-label") ?? b?.textContent?.trim() ?? "";
const buttons = (q: string) => [...document.querySelectorAll<HTMLElement>(`${q} button`)];
const button = (l: string) => must(buttons("body").find((b) => label(b) === l), l);
const stops = (q: string) => buttons(q).filter((b) => b.tabIndex === 0).map(label);
const at = () => label(document.activeElement);
const press = async (l: string) => { const b = button(l); b.focus(); act(() => b.click()); await settle(); };
const key = async (k: string) => { act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };

describe("a long list in a settings card", () => {
  function List({ n }: { n: number }) {
    const [rows, setRows] = useState(() => Array.from({ length: n }, (_, i) => `App ${i}`));
    return h(LongList<string>, { rows, idOf: (r) => r, words: (r) => r, noun: ["app", "apps"], children: (r) => h("div", { class: "set-row" },
      r !== "App 2" && h(Toggle, { label: `Details for ${r}`, on: true, disabled: r === "App 1" }), h(Toggle, { label: `Allow ${r}`, on: true }),
      h(Button, { label: `Remove ${r}`, onClick: () => setRows((all) => all.filter((x) => x !== r)) }, "Remove")) });
  }
  const ROWS = ".set-long-rows";

  it("keeps every stop while it is short, and is one stop once all of it shows", async () => {
    await show(h(List, { n: 12 }));
    expect(stops(ROWS)).toHaveLength(17);
    await press("Show all 12");
    expect(new Set(buttons(ROWS).filter((b) => b.tabIndex === 0).map((b) => b.closest(".set-row"))).size).toBe(1);
    expect(at()).toBe("Details for App 6");
    expect(stops(ROWS)).toEqual(["Details for App 6", "Allow App 6", "Remove App 6"]);
    await press("Show fewer");
    expect(stops(ROWS)).toHaveLength(17);
  });
  it("goes to the same control of the next row, or to one that can be pressed there", async () => {
    await show(h(List, { n: 12 }));
    await press("Show all 12");
    await key("Home");
    expect(at()).toBe("Details for App 0");
    await key("ArrowDown");
    expect(at()).toBe("Allow App 1");
    await key("ArrowDown");
    expect(at()).toBe("Allow App 2");
    await key("End");
    expect(at()).toBe("Allow App 11");
    await key("ArrowUp");
    expect(at()).toBe("Allow App 10");
    expect(stops(ROWS)).toEqual(["Details for App 10", "Allow App 10", "Remove App 10"]);
  });
  it("puts the keyboard on the same control of the row that took its place", async () => {
    await show(h(List, { n: 12 }));
    await press("Show all 12");
    button("Remove App 7").focus();
    await press("Remove App 7");
    expect(at()).toBe("Remove App 8");
    await press("Remove App 8");
    expect(at()).toBe("Remove App 9");
    expect(stops(ROWS)).toEqual(["Details for App 9", "Allow App 9", "Remove App 9"]);
  });
  it("leaves a list with something to type in alone", async () => {
    const rows = Array.from({ length: 12 }, (_, i) => `Link ${i}`);
    await show(h(LongList<string>, { rows, idOf: (r) => r, words: (r) => r, noun: ["link", "links"], children: (r) => h("div", null, h("input", { "aria-label": r }), h(Button, null, `Remove ${r}`)) }));
    await press("Show all 12");
    expect(stops(ROWS)).toHaveLength(12);
  });
});

it("the assistants to add are one stop once all of them show", async () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ id: `a${i}`, name: `A${i}`, version: "1", description: "x", distribution: "npx" as const }));
  await show(h(AcpRegistry, { list: async () => rows, register: async () => ({}) }));
  await press("Show all 20");
  const first = at();
  expect(stops(".set-row")).toEqual([first]);
  await key("ArrowDown");
  expect(at()).not.toBe(first);
  await key("End");
  expect(at()).toBe("Add A19");
  await key("Home");
  expect(at()).toBe("Add A0");
});

it("the third-party packages are one stop, and an open one keeps its own", async () => {
  const components = Array.from({ length: 20 }, (_, i) => ({ kind: "npm", name: `pkg-${String(i).padStart(2, "0")}`, version: "1.0.0", declaredLicense: "MIT", texts: ["mit"] }));
  await show(h(Licences, { data: { components, texts: { mit: { license: "MIT", text: "words" } }, notBundled: [] } as never }));
  const hits = () => [...document.querySelectorAll<HTMLElement>(".lic-hit")];
  expect(hits()).toHaveLength(20);
  expect(hits().filter((b) => b.tabIndex === 0)).toEqual([hits()[0]]);
  hits()[0]?.focus();
  await key("ArrowDown");
  act(() => hits()[1]?.click()); await settle();
  expect(document.querySelector<HTMLElement>(".lic-row summary")?.getAttribute("tabindex")).not.toBe("-1");
  await key("End");
  expect(document.activeElement).toBe(hits()[19]);
  expect(document.querySelector<HTMLElement>(".lic-row summary")?.getAttribute("tabindex")).toBe("-1");
});

it("a long list of a provider's models is one stop, and Remove goes on to the next", async () => {
  const p = { id: "p", kind: "ollama", models: Array.from({ length: 12 }, (_, i) => `m${i}`) };
  await show(h(ProviderModelsDialog, { provider: p, providers: [p], routing: {}, onSaved: () => {}, onClose: () => {} } as never));
  expect(stops(".pm-list")).toEqual(["Remove m0"]);
  button("Remove m0").focus();
  await key("ArrowDown");
  expect(at()).toBe("Remove m1");
  await press("Remove m1");
  expect(at()).toBe("Remove m2");
  await key("End");
  expect(at()).toBe("Remove m11");
});

it("a long list of updates is one stop, with the arrows between the apps", async () => {
  const entries = Array.from({ length: 10 }, (_, i) => ({ packageId: `com.a.app${i}`, name: `App ${i}`, versions: [], installed: { version: "1.0.0" }, latest: "1.1.0", version: "1.1.0" }));
  await show(h(UpdatesList, { entries, tree: undefined, onDetails: () => {}, onUpdate: () => {}, onDone: () => {}, batchContext: undefined, toast: () => {} } as never));
  const rows = () => [...document.querySelectorAll<HTMLElement>("[data-update-row]")], update = (i: number) => must([...must(rows()[i]).querySelectorAll<HTMLElement>("button")].at(-1));
  expect(rows()).toHaveLength(10);
  expect(new Set(buttons("[data-update-row]").filter((b) => b.tabIndex === 0).map((b) => b.closest("li")))).toEqual(new Set([rows()[0]]));
  update(0).focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(update(1));
  await key("End");
  expect(document.activeElement).toBe(update(9));
});

it("the commands under Shortcuts are one stop, and Record keeps the keyboard on its row", async () => {
  await show(h(Shortcuts, { navigate: () => {}, toast: () => {}, openApp: () => {} } as never));
  const rows = () => [...document.querySelectorAll<HTMLElement>(".sc-row")];
  expect(rows().length).toBeGreaterThan(8);
  expect(new Set(buttons(".sc-row").filter((b) => b.tabIndex === 0).map((b) => b.closest(".sc-row")))).toEqual(new Set([rows()[0]]));
  must(rows()[0]).querySelector<HTMLElement>("button")?.focus();
  await key("ArrowDown");
  const second = at();
  expect(document.activeElement?.closest(".sc-row")).toBe(rows()[1]);
  act(() => (document.activeElement as HTMLElement).click()); await settle();
  // The keys are the recorder's while it waits for one.
  expect(document.activeElement?.getAttribute("role")).toBe("textbox");
  await key("Escape");
  expect(at()).toBe(second);
  await key("End");
  expect(document.activeElement?.closest(".sc-row")).toBe(rows().at(-1));
  // A pick in the search of Settings still lands on a row that is no Tab stop just now.
  focusSetting("key.do5", root, { focus: true });
  expect(at()).toBe("Record a key for Do 05");
});

it("a long list of reminders is one stop, and taking one off goes on to the next", async () => {
  // Two days away and more: what comes before tomorrow morning can also be put off, at whatever hour this runs.
  let list = Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, text: `Thing ${i}`, when: "Once", nextAt: Date.now() + (i + 2) * 3_600_000 * 24 }));
  vi.spyOn(api, "invoke").mockImplementation(async (r) => { if (r.action.includes(".remove.")) list = list.filter((x) => x.id !== (r.input as { id: string }).id); return { status: "ok", invocation: "i", output: { reminders: list } } as never; });
  apps.value = [{ id: "dev.mini.platform", enabled: true, manifest: { name: "Platform tools", views: [] } }] as never;
  act(() => render(h(RemindersPage, { navigate: () => {}, openApp: () => {}, toast: () => {} } as never), root)); await settle(); await settle();
  expect(stops(".rem-row")).toEqual(["Mark Thing 0 as done", "Change Thing 0", "Take off Thing 0"]);
  button("Take off Thing 0").focus();
  await key("ArrowDown");
  expect(at()).toBe("Take off Thing 1");
  await press("Take off Thing 1"); await settle();
  expect(at()).toMatch(/Thing 2( as done)?$/);
  apps.value = [];
});
