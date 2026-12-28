// @vitest-environment happy-dom
// "Your work across workspaces" on the home page (labs.acrossDay), its line of hours: a lane a workspace on one line of hours, a clash said in words, each
// event opened in its own workspace; the same as one list in a narrow pane; and nothing read or drawn when it must not be.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { api } from "../api/client";
import type { SbEntry } from "../state/sidebarModel";
import { EVERY_MS, readAcross, resetAcrossForTests } from "../state/acrossDayStore";
import { presenting } from "../state/audience";
import { labAcrossDay } from "../state/labSignals";
import { emptyLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { parseOther, isOtherItem } from "../state/otherWorkspaceModel";
import { resetOtherWorkspaceForTests } from "../state/otherWorkspace";
import { now } from "../state/sidebar";
import { apps, contexts, layout, pendingRequests, recents, winW } from "../state/store";
import { must } from "../testSupport";
import { Panes } from "./Panes";

vi.mock("../state/sidebar", async (orig) => {
  const { signal } = await import("@preact/signals");
  return { ...(await orig<Record<string, unknown>>()), entries: signal<SbEntry[]>([]), wireSidebar: () => undefined };
});
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const NOW = new Date(2026, 11, 9, 11, 20).getTime(), DAY = "2026-12-09";
const SCHEDULE = "dev.mini.schedule", EVENTS = "schedule.events.list.v1";
const app = (id: string, name: string, action: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { id, name, category: "productivity", capabilities: [], actions: [{ id: action, title: name, sideEffect: "none" }], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const own = () => [app(SCHEDULE, "Schedule", EVENTS)];
const tree = (extra = 0) => ({ active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Personal" }, ...Array.from({ length: extra }, (_, i) => ({ id: `local:${i}`, name: `Side ${i}` }))], accounts: [{ id: "acc", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Acme", role: "member", projects: [] }] }] }] }) as never;
const ACME = { account: "acc", org: "org", workspace: "acc/ws" };
const ev = (title: string, from: string, to: string, more: object = {}) => ({ id: `e-${title}`, title, start: `${DAY}T${from}`, end: `${DAY}T${to}`, day: DAY, ...more });

let days: Record<string, object[] | "fails">, calls: InvokeRequest[], root: HTMLElement;
const plain = (s: string | null | undefined) => (s ?? "").replace(/\s/g, " ");
/** Reads start in an effect, so they are waited for after the drawing. */
const wait = () => act(async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); });
const show = async () => { act(() => render(h(Panes, {}), root)); await wait(); };
const section = () => root.querySelector<HTMLElement>('[data-home="across"]');
const lanes = () => [...root.querySelectorAll<HTMLElement>(".ha-lane")];
const block = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>(".ha-event")].find((b) => b.textContent === title));
const other = () => { const i = layout.value.items.find(isOtherItem); return i && parseOther(i.params); };
const width = (px: number) => vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(px);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  now.value = NOW; winW.value = 1600; layoutMode.value = "shell"; layout.value = emptyLayout();
  apps.value = own(); pendingRequests.value = []; recents.value = []; contexts.value = tree(); labAcrossDay.value = true;
  resetAcrossForTests(); resetOtherWorkspaceForTests();
  calls = [];
  days = { "local:me": [ev("Dentist", "15:00", "15:30", { private: true })], "acc/ws": [ev("Design review", "15:00", "16:00", { yours: true }), ev("Stand-up", "09:00", "09:15")] };
  vi.spyOn(api, "shellApps").mockImplementation(async () => own());
  vi.spyOn(api, "portal").mockImplementation(async () => ({ tasks: [], notifications: [] }));
  vi.spyOn(api, "invoke").mockImplementation(async (r) => {
    calls.push(r);
    const ws = r.context?.workspace ?? "", events = days[ws] ?? [];
    if (events === "fails") throw new Error("no");
    return { status: "ok", invocation: "i", output: { events, now: "", truncated: false } };
  });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); labAcrossDay.value = false; presenting.value = false; apps.value = []; contexts.value = null; layout.value = emptyLayout();
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

it("a lane a workspace, the one in front first, and the clash said in words", async () => {
  await show();
  expect(section()?.querySelector("h3")?.textContent).toBe("Your work across workspaces");
  expect(lanes().map((l) => l.querySelector(".ha-head")?.textContent)).toEqual(["Personal Here", "Acme"]);
  expect([...root.querySelectorAll(".ha-event")].map((b) => b.textContent)).toEqual(["Dentist", "Design review"]);
  expect(plain(block("Design review").getAttribute("aria-label"))).toBe("Design review, 3:00 PM to 4:00 PM, Acme. Overlaps with Dentist in Personal");
  expect(block("Design review").querySelector("svg")).not.toBeNull();
  expect([...root.querySelectorAll(".ha-clashes li")].map((l) => plain(l.textContent))).toEqual(["Dentist in Personal and Design review in Acme are both at 3:00 PM."]);
  // Asked as the person, in each workspace's own context.
  expect(calls.map((c) => [c.context, c.input])).toEqual([[{ workspace: "local:me" }, { from: DAY, to: DAY, limit: 100 }], [ACME, { from: DAY, to: DAY, limit: 100 }]]);
});

it("an event opens in Schedule in its own workspace", async () => {
  await show();
  act(() => { block("Design review").click(); });
  expect(other()).toEqual({ context: ACME, app: SCHEDULE, view: "main", params: { eventId: "e-Design review", day: DAY } });
  expect(contexts.value?.active.workspace).toBe("local:me");
  act(() => { layout.value = emptyLayout(); });
  await wait();
  act(() => { block("Dentist").click(); });
  expect(layout.value.items).toMatchObject([{ appId: SCHEDULE, params: { eventId: "e-Dentist", day: DAY } }]);
});

it("the keyboard reaches the events: the arrows go from the question to them, and every one is a button with its name", async () => {
  const box = (top: number, left: number) => ({ top, bottom: top + 28, left, right: left + 60, x: left, y: top, width: 60, height: 28, toJSON: () => "" }) as DOMRect;
  await show();
  const ask = document.createElement("input"); ask.className = "home-ask-input";
  must(root.querySelector(".home-col")).prepend(ask);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this === ask) return box(0, 200);
    return this.classList.contains("ha-event") ? box(100, this.textContent === "Dentist" ? 200 : 300) : box(500, 0);
  });
  ask.focus();
  const press = (key: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  press("ArrowDown");
  expect(document.activeElement).toBe(block("Dentist"));
  press("ArrowRight");
  expect(document.activeElement).toBe(block("Design review"));
  expect([...root.querySelectorAll<HTMLElement>(".ha-stop")].every((b) => b.tagName === "BUTTON" && b.tabIndex === 0)).toBe(true);
});

it("a narrow pane has one list, six rows and the rest behind a button, with the clash under its row", async () => {
  width(400);
  days["acc/ws"] = [ev("Design review", "15:00", "16:00"), ...Array.from({ length: 7 }, (_, i) => ev(`Talk ${i}`, `16:0${i}`, "17:00"))];
  await show();
  const rows = () => [...root.querySelectorAll<HTMLButtonElement>(".ha-rows .home-row")].map((r) => plain(r.textContent));
  expect(lanes()).toHaveLength(0);
  expect(rows()).toHaveLength(6);
  expect(rows().slice(0, 2)).toEqual(["3:00 PMDentist · PersonalOverlaps with Design review in Acme", "3:00 PMDesign review · AcmeOverlaps with Dentist in Personal"]);
  const more = must(root.querySelector<HTMLButtonElement>(".ha-more"));
  expect([more.textContent, more.getAttribute("aria-expanded")]).toEqual(["Show 3 more", "false"]);
  act(() => { more.focus(); more.click(); });
  expect(rows()).toHaveLength(9);
  expect(document.activeElement).toBe(more);
});

it("a workspace that does not answer keeps its last answer and says so", async () => {
  await show();
  days["acc/ws"] = "fails";
  vi.setSystemTime(NOW + EVERY_MS);
  await act(async () => { await readAcross(EVERY_MS); });
  expect(lanes()[1]?.textContent).toContain("Design review");
  expect(lanes()[1]?.textContent).toContain("Couldn't be read just now");
  expect(root.querySelectorAll(".ha-clashes li")).toHaveLength(1);
});

it("reads again only after its time, and says how many workspaces are left out", async () => {
  contexts.value = tree(7);
  days["local:0"] = [ev("Walk", "14:00", "14:30")];
  await show();
  expect(lanes()).toHaveLength(6);
  expect(section()?.textContent).toContain("And 3 more workspaces");
  const n = calls.length;
  expect(n).toBe(6);
  vi.setSystemTime(NOW + EVERY_MS - 1);
  await act(async () => { await readAcross(EVERY_MS); });
  expect(calls).toHaveLength(n);
});

it("draws and asks nothing with the lab off, in the only workspace, or while presenting", async () => {
  labAcrossDay.value = false;
  await show();
  act(() => { labAcrossDay.value = true; presenting.value = true; });
  await wait();
  act(() => { presenting.value = false; contexts.value = { ...(tree() as object), accounts: [] } as never; });
  await wait();
  expect(section()).toBeNull();
  expect(calls).toEqual([]);
  act(() => { contexts.value = tree(); });
  await wait();
  expect(section()).not.toBeNull();
  act(() => { presenting.value = true; });
  expect(section()).toBeNull();
  expect(root.textContent).not.toContain("Dentist");
});

it("is not there when only the workspace in front has something left", async () => {
  days["acc/ws"] = [ev("Stand-up", "09:00", "09:15")];
  await show();
  expect(calls).toHaveLength(2);
  expect(section()).toBeNull();
});
