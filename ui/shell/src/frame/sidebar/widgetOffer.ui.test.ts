// @vitest-environment happy-dom
// The one line the sidebar's widget block offers while the person has chosen no widget: which set, one press to add it with Undo, gone
// for good after either answer, and not there for somebody who has a widget of their own.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { momentMemory } from "../../state/moments";
import { apps, toasts } from "../../state/store";
import { usageInfo } from "../../state/usage";
import { OFFER_KEY, resetWidgetOfferForTest } from "../../state/widgetOffer";
import { sidebarLoaded, sidebarWidgets } from "../../state/widgets";
import { must } from "../../testSupport";
import { SidebarWidgets } from "./Widgets";

const app = (id: string, widgets: [string, string][]) => ({ id: `dev.mini.${id}`, enabled: true, manifest: { id: `dev.mini.${id}`, name: id, views: [], widgets: widgets.map(([w, title]) => ({ id: w, title, action: "x", placements: ["sidebar"], sizes: ["s", "m"], defaultSize: "m" })) } }) as never;
const SYSMON = { id: "sysmon-summary", app: "dev.mini.sysmon", widget: "summary", size: "m" as const };
let root: HTMLElement;
const line = () => root.querySelector<HTMLElement>(".sw-offer");
const show = async () => { await act(async () => { render(h(SidebarWidgets, {}), root); }); };

beforeEach(() => {
  localStorage.clear();
  resetWidgetOfferForTest();
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 0 });
  vi.spyOn(api, "widgetRead").mockImplementation(() => new Promise(() => {}));
  apps.value = [app("sysmon", [["summary", "System use"]]), app("schedule", [["next", "Up next"]]), app("teamboard", [["my-open", "My open tasks"]]), app("habits", [["today", "Habits today"]]), app("chores", [["due", "Due chores"]])];
  sidebarLoaded.value = true;
  sidebarWidgets.value = [SYSMON];
  usageInfo.value = null;
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; sidebarWidgets.value = []; sidebarLoaded.value = false; usageInfo.value = null; toasts.value = []; localStorage.clear(); resetWidgetOfferForTest(); vi.restoreAllMocks(); });

it("adds the set in one press, says what came, and Undo takes it away without asking again", async () => {
  await show();
  expect(line()?.textContent).toBe("Add 2 widgets: Plan my day");
  await act(async () => { must(line()?.querySelector<HTMLButtonElement>(".sw-add")).click(); });
  expect(sidebarWidgets.value.map((w) => w.widget)).toEqual(["next", "my-open", "summary"]);
  expect(line()).toBeNull();
  const said = must(toasts.value.at(-1));
  expect(said.text).toBe("Up next and My open tasks are in the sidebar.");
  await act(async () => { said.onAction?.(); });
  expect(sidebarWidgets.value.map((w) => w.widget)).toEqual(["summary"]);
  expect(line()).toBeNull();
});

it("goes for good when declined, and takes the tip about widgets with it", async () => {
  await show();
  await act(async () => { must(line()?.querySelector<HTMLButtonElement>('[aria-label="No, thanks"]')).click(); });
  expect(line()).toBeNull();
  expect(localStorage.getItem(OFFER_KEY)).not.toBeNull();
  expect(momentMemory.value.done).toContain("widget");
  resetWidgetOfferForTest();
  act(() => render(null, root));
  await show();
  expect(line()).toBeNull();
});

it("fits the apps the person opens, and stays away when the organisation turned suggestions off", async () => {
  usageInfo.value = { enabled: true, proactive: true, windowDays: 30, apps: [{ app: "dev.mini.habits", opens: 4, actions: [] }, { app: "dev.mini.chores", opens: 1, actions: [] }] };
  await show();
  expect(line()?.textContent).toBe("Add 2 widgets: Home and habits");
  await act(async () => { usageInfo.value = { ...must(usageInfo.value), proactive: false }; });
  expect(line()).toBeNull();
});

it("is not for somebody who chose a widget, also after they removed it again", async () => {
  sidebarWidgets.value = [SYSMON, { id: "mine", app: "dev.mini.habits", widget: "today" }];
  await show();
  expect(line()).toBeNull();
  await act(async () => { sidebarWidgets.value = []; });
  expect(line()).toBeNull();
});
