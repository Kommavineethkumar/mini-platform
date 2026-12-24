// @vitest-environment happy-dom
// The quiet Tidy offer (TidyOffer.tsx): "12 tabs untouched for 3 days" above the loose tabs, with Tidy and Not now, in the
// Day thread's tray and in the Stacks layout. Tidy opens the review card for those tabs only; both buttons snooze it for a week.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import type { ViewItem } from "../../state/layout";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { folded, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, toasts, winW } from "../../state/store";
import { TIDY_OFFER_KEY, TIDY_OFFER_MIN, TIDY_OFFER_SNOOZE_MS, tidyOfferMin, tidyOfferUntil } from "../../state/tidyOffer";
import { looseNotNow } from "./kinLoose";
import { StacksList } from "./Stacks";
import { ThreadList } from "./Thread";
import { closeTidy, tidyReview } from "./tidyApply";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, invoke: vi.fn(), actions: vi.fn(async () => []) } };
});
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const B = "dev.mini.browser";
const DAY = 86_400_000;
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({
  appId: B, id, kind: "tab", title: `Recipe ${id}`, url: `https://cooking.example/${id}`, openedAt: T - 9 * DAY, lastActiveAt: T - 4 * DAY, ownerInstance: "b", ...extra,
});
/** `n` loose tabs untouched for 4 days, all from one site, and two in use right now. */
const rows = (n: number): SbEntry[] => [
  tab("now1", { title: "Today one", url: "https://today.example/1", lastActiveAt: T - 1000 }),
  tab("now2", { title: "Today two", url: "https://today.example/2", lastActiveAt: T - 2000 }),
  ...Array.from({ length: n }, (_, i) => tab(`old${i}`)),
];

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  tidyOfferUntil.value = 0;
  tidyOfferMin.value = TIDY_OFFER_MIN;
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor")];
  sidebarEntries.value = rows(12);
  folded.value = new Set();
  lensByApp.value = { [B]: "stacks" };
  now.value = T;
  layout.value = { mode: 2, items: [v("b", B), v("e", "editor")] };
  focusedId.value = "b";
  toasts.value = [];
  looseNotNow.value = new Set();
  setSidebarLayout("thread", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.mocked(api.invoke).mockReset();
});
afterEach(() => { closeTidy(); act(() => render(null, root)); root.remove(); tidyOfferUntil.value = 0; tidyOfferMin.value = TIDY_OFFER_MIN; resetLabsForTest(); __resetRoomsForTests(""); });

const thread = () => h(ThreadList, { onMenu: vi.fn() });
const stacks = () => h(StacksList, { onMenu: vi.fn() });
const draw = (c: ComponentChild = thread()) => act(() => render(c, root));
const q = <E extends Element = HTMLElement>(sel: string) => must(root.querySelector<E>(sel), sel);
const offer = () => root.querySelector<HTMLElement>(".tidy-offer");
const cardTabs = () => [...root.querySelectorAll(".tidy-tab .t")].map((x) => x.textContent);

describe.each([["the Day thread's tray", thread], ["the Stacks layout", stacks]])("in %s", (_name, view) => {
  it("shows one line with the count, Tidy and Not now, above the loose tabs bar", () => {
    draw(view());
    const o = must(offer());
    expect(o.querySelector(".words")?.textContent).toBe("12 tabs untouched for 3 days");
    expect(o.tagName).toBe("UL");
    expect(o.getAttribute("aria-label")).toBe("Tidy untouched tabs");
    expect([...o.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Tidy", "Not now"]);
    if (_name.startsWith("the Day")) expect(o.nextElementSibling?.classList.contains("sb-loose")).toBe(true);
    expect(root.querySelectorAll(".tidy-offer")).toHaveLength(1);
    expect(root.querySelector(".tidy-review")).toBeNull();
    expect(api.invoke).not.toHaveBeenCalled();
  });

  it("names its buttons for a screen reader and is not an alert", () => {
    draw(view());
    expect(q(".tidy-offer-go").getAttribute("aria-label")).toBe("Tidy: review groups for the untouched tabs");
    expect(q(".tidy-offer-not").getAttribute("aria-label")).toBe("Not now, ask again in a week");
    expect(root.querySelector(".tidy-offer [role='alert'], .tidy-offer [role='status'], .tidy-offer [aria-live]")).toBeNull();
  });

  it("is not there with 9 untouched tabs", () => {
    sidebarEntries.value = rows(9);
    draw(view());
    expect(offer()).toBeNull();
    expect(root.querySelector(".sb-loose")).not.toBeNull();
  });

  it("stays away when the person turned it off in Settings, however many tabs are untouched", () => {
    tidyOfferMin.value = 0;
    sidebarEntries.value = rows(40);
    draw(view());
    expect(offer()).toBeNull();
    expect(root.querySelector(".sb-loose .sb-tidy")).not.toBeNull();
  });

  it("waits for 20 tabs when the person asked for 20, and shows the true count then", () => {
    tidyOfferMin.value = 20;
    sidebarEntries.value = rows(19);
    draw(view());
    expect(offer()).toBeNull();
    act(() => { sidebarEntries.value = rows(21); });
    expect(must(offer()).querySelector(".words")?.textContent).toBe("21 tabs untouched for 3 days");
  });

  it("comes back at once when the person turns it on again", () => {
    tidyOfferMin.value = 0;
    draw(view());
    expect(offer()).toBeNull();
    act(() => { tidyOfferMin.value = 10; });
    expect(offer()).not.toBeNull();
  });

  it("is not there when the tabs were used a day ago", () => {
    sidebarEntries.value = rows(12).map((e) => ({ ...e, lastActiveAt: T - DAY }));
    draw(view());
    expect(offer()).toBeNull();
  });

  it("Tidy opens the review card for the untouched tabs only, hides the line and snoozes it a week", () => {
    draw(view());
    act(() => q<HTMLButtonElement>(".tidy-offer-go").click());
    expect(offer()).toBeNull();
    expect(document.activeElement).toBe(q(".tidy-review"));
    expect(cardTabs()).toHaveLength(12);
    expect(cardTabs().join(" ")).not.toContain("Today");
    expect(tidyReview.value?.loose).toHaveLength(12);
    expect(JSON.parse(localStorage.getItem(TIDY_OFFER_KEY) ?? "null")).toBe(T + TIDY_OFFER_SNOOZE_MS);
    expect(api.invoke).not.toHaveBeenCalled();
  });

  it("while the line shows, it holds the only Tidy button: the loose tabs bar does not add a second one", () => {
    draw(view());
    expect(offer()).not.toBeNull();
    expect([...root.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Tidy")).toHaveLength(1);
    expect(root.querySelector(".sb-tidy")).toBeNull();
    expect(root.textContent).not.toContain("Sort these into groups by task");
  });

  it("the Tidy button opens the card for all the loose tabs once the line is gone", () => {
    draw(view());
    act(() => q<HTMLButtonElement>(".tidy-offer-not").click());
    expect(offer()).toBeNull();
    act(() => q<HTMLButtonElement>(".sb-tidy").click());
    expect(tidyReview.value?.loose).toHaveLength(14);
  });

  it("Not now hides the line without a card or a toast, keeps the keyboard on the Tidy button, and snoozes a week", async () => {
    draw(view());
    q<HTMLButtonElement>(".tidy-offer-not").focus();
    act(() => q<HTMLButtonElement>(".tidy-offer-not").click());
    await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
    expect(offer()).toBeNull();
    expect(tidyReview.value).toBeNull();
    expect(toasts.value).toEqual([]);
    expect(document.activeElement).toBe(q(".sb-tidy"));
    expect(JSON.parse(localStorage.getItem(TIDY_OFFER_KEY) ?? "null")).toBe(T + TIDY_OFFER_SNOOZE_MS);
  });

  it("comes back after 7 days, and not a minute before", () => {
    draw(view());
    act(() => q<HTMLButtonElement>(".tidy-offer-not").click());
    act(() => { now.value = T + TIDY_OFFER_SNOOZE_MS - 60_000; });
    expect(offer()).toBeNull();
    act(() => { now.value = T + TIDY_OFFER_SNOOZE_MS; });
    expect(offer()).not.toBeNull();
  });

  it("stays away while the review card is open, and after it is closed (opening it snoozed the line)", () => {
    draw(view());
    act(() => q<HTMLButtonElement>(".tidy-offer-go").click());
    expect(tidyReview.value).not.toBeNull();
    expect(offer()).toBeNull();
    act(() => closeTidy());
    expect(offer()).toBeNull();
  });

  it("stays away when the proposal would be empty", () => {
    sidebarEntries.value = Array.from({ length: 12 }, (_, i) => tab(`x${i}`, { title: ["Zebra", "Kiwi", "Plum", "Mango", "Olive", "Quince", "Fig", "Lime", "Pear", "Date", "Rye", "Oat"][i], url: `https://s${i}.example/` }));
    draw(view());
    expect(offer()).toBeNull();
  });

  it("is quiet for a person whose tabs were all in use: nothing about it on screen", () => {
    sidebarEntries.value = rows(0);
    draw(view());
    expect(root.textContent).not.toContain("untouched");
  });

  it("stays away while a Kin Stack them line shows, and returns after Not now on that line", () => {
    labKin.value = true;
    sidebarEntries.value = [
      ...rows(12).filter((e) => e.id !== "old1" && e.id !== "old2"),
      tab("old1", { title: "Recipe old1", from: [{ rel: "opened", id: "old0" }] }),
      tab("old2", { title: "Recipe old2", from: [{ rel: "opened", id: "old1" }] }),
    ];
    draw(view());
    expect(root.querySelector(".kin-loose")).not.toBeNull();
    expect(offer()).toBeNull();
    act(() => q<HTMLButtonElement>(".kin-loose-not").click());
    expect(root.querySelector(".kin-loose")).toBeNull();
    expect(offer()).not.toBeNull();
  });
});

describe("a snooze that cannot be trusted", () => {
  it("a time far in the future from a clock set back does not hide the line", () => {
    tidyOfferUntil.value = T + 90 * DAY;
    draw();
    expect(offer()).not.toBeNull();
  });
  it("a snooze set a day ahead keeps the line away", () => {
    tidyOfferUntil.value = T + DAY;
    draw();
    expect(offer()).toBeNull();
  });
});
