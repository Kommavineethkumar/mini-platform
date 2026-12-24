// @vitest-environment happy-dom
// PTL-46: under 640 px the Portal's side nav becomes a drill-down. The open section fills the pane under a bar with a
// Back button; Back shows the section list (› on each row, grouped, the open one marked); a row opens its section.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "./session";

const width = vi.hoisted(() => ({ px: 500 }));
vi.mock("./kitx", async (orig) => ({ ...(await orig<typeof import("./kitx")>()), useWidth: () => [() => {}, width.px] }));
vi.mock("./sections/Home", () => ({ Home: () => h("section", null, "home body") }));
vi.mock("./sections/Approvals", () => ({ Approvals: () => h("section", null, "approvals body") }));
vi.mock("./sections/Members", () => ({ Members: () => h("section", null, "members body") }));
vi.mock("./sections/Devices", () => ({ Devices: () => h("section", null, "devices body") }));
vi.mock("./sections/Catalog", () => ({ Catalog: () => h("section", null, "catalog body") }));

const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
function need<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(name)) as HTMLButtonElement | undefined;

function session(go = vi.fn(), section = "home", over: Partial<Session> = {}): Session {
  return {
    account: "acct", role: "admin", isOperator: false, isAdmin: true, seesAdmin: true,
    org: { id: "org1", name: "Halcyon Works", role: "admin" }, me: { orgs: [{ id: "org1", name: "Halcyon Works", role: "admin" }] }, nav: { section, params: {} },
    badges: { approvals: 4, catalog: 0, devices: 0, members: 0, invited: 0 }, go, switchOrg: vi.fn(), portalHost: "", liveOn: false, liveAt: 0, ...over,
  } as unknown as Session;
}

let app: typeof import("./app");
let sessionMod: typeof import("./session");
// The shell module is large: load it once, outside the per-test timeout.
beforeAll(async () => { app = await import("./app"); sessionMod = await import("./session"); }, 60_000);

async function mount(s: Session) {
  const { Shell } = app;
  const { SessionProvider } = sessionMod;
  act(() => render(h(SessionProvider, { session: s, children: h(Shell, { session: s, pendingSection: null, clearPending: () => {} }) }), root));
  await flush();
}

beforeEach(() => { width.px = 500; document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

it("shows the open section under a bar with Back, and no section picker", async () => {
  await mount(session());
  expect(root.querySelector("select")).toBeNull();
  expect(root.querySelector(".portal-topbar h1")?.textContent).toBe("Home");
  expect(button("Back to all sections")).toBeTruthy();
  expect(root.querySelector("main")?.textContent).toContain("home body");
});

it("Back shows the drill-down list; a row opens its section", async () => {
  const go = vi.fn();
  await mount(session(go));
  act(() => need(button("Back to all sections"), "Back").click());
  const nav = need(root.querySelector("nav[aria-label='Portal sections']"), "section list");
  expect(nav).toBeTruthy();
  expect([...nav.querySelectorAll("h2")].map((x) => x.textContent)).toEqual(["Halcyon Works"]);
  expect(root.querySelector(".portal-topbar h1")?.textContent).toBe("Halcyon Works");
  // The open section stays mounted, hidden, so going back to it keeps its place.
  expect((root.querySelector("main") as HTMLElement).hidden).toBe(true);
  expect(nav.querySelector("[aria-current='page']")?.textContent).toContain("Home");
  // Admin is one row, with what waits there; it drills into its own list under a bar with Back.
  const adminRow = need([...nav.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Admin")), "Admin row");
  expect(adminRow.textContent).toContain("4");
  expect(nav.textContent).not.toContain("Approvals");
  act(() => adminRow.click());
  expect(root.querySelector(".portal-topbar h1")?.textContent).toBe("Admin");
  const admin = need(root.querySelector("nav[aria-label='Portal sections']"), "admin list");
  expect([...admin.querySelectorAll("h2")].map((x) => x.textContent)).toEqual(["Admin"]);
  const approvals = need([...admin.querySelectorAll("button")].find((b) => b.textContent?.includes("Approvals")), "Approvals row");
  act(() => approvals.click());
  expect(go).toHaveBeenCalledWith("approvals");
  expect(root.querySelector("nav[aria-label='Portal sections']")).toBeNull();
  expect((root.querySelector("main") as HTMLElement).hidden).toBe(false);
});

it("reopening the open section from the list does not navigate again", async () => {
  const go = vi.fn();
  await mount(session(go));
  act(() => need(button("Back to all sections"), "Back").click());
  const home = need([...root.querySelectorAll("nav button")].find((b) => b.textContent?.includes("Home")), "Home row");
  act(() => (home as HTMLButtonElement).click());
  expect(go).not.toHaveBeenCalled();
  expect(root.querySelector("main")?.textContent).toContain("home body");
});

it("keeps the side nav at 640 px and wider", async () => {
  width.px = 900;
  await mount(session());
  expect(button("Back to all sections")).toBeUndefined();
  expect(root.querySelector("nav[aria-label='Portal sections']")).toBeNull();
  expect(root.querySelector("main")?.textContent).toContain("home body");
});

// ---- nav items and page tabs (nav.ts): a nav item owns one or more sections; with more than one, the page shows tabs.

const tabs = () => [...root.querySelectorAll<HTMLButtonElement>(".portal-navtabs [role='tab']")];
const navRows = () => [...root.querySelectorAll<HTMLButtonElement>("nav[aria-label='Sections'] button.row")];

it("the list shows nav items, not every section", async () => {
  await mount(session());
  act(() => need(button("Back to all sections"), "Back").click());
  const listRows = () => [...need(root.querySelector("nav[aria-label='Portal sections']"), "list").querySelectorAll("li")].map((li) => li.querySelector(".t, [class*='title']")?.textContent ?? li.textContent);
  const top = listRows();
  expect(top).toHaveLength(8);
  expect(top.at(-1)).toContain("Admin");
  act(() => need(button("Admin"), "Admin row").click());
  const rows = [...top.slice(0, -1), ...listRows()];
  expect(rows).toHaveLength(15);
  for (const label of ["Library", "Agent work", "People and access", "Apps", "Activity"]) expect(rows.some((r) => r?.includes(label)), label).toBe(true);
  for (const label of ["Knowledge", "Devices", "Offboarding", "App settings"]) expect(rows.some((r) => r?.includes(label)), label).toBe(false);
});

it("a section inside a nav item marks the item and shows its tabs; the bar names the item", async () => {
  const go = vi.fn();
  await mount(session(go, "devices", { badges: { approvals: 0, catalog: 0, devices: 2, members: 3, invited: 0 } } as Partial<Session>));
  expect(root.querySelector(".portal-topbar h1")?.textContent).toBe("People and access");
  expect(root.querySelector(".portal-navtabs [role='tablist']")?.getAttribute("aria-label")).toBe("People and access");
  expect(tabs().map((t) => t.textContent)).toEqual(["Members", "Offboarding", "Groups and roles", "Devices2, 2 waiting"]);
  expect(tabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent).toContain("Devices");
  expect(root.querySelector("main")?.getAttribute("aria-label")).toBe("Devices");
  expect(root.querySelector("main")?.textContent).toContain("devices body");
  act(() => need(tabs().find((t) => t.textContent?.startsWith("Members")), "Members tab").click());
  expect(go).toHaveBeenCalledWith("members");
  // The item's badge is its sections' counts added up, and the item is the current row of the list.
  act(() => need(button("Back to all sections"), "Back").click());
  const current = need(root.querySelector("nav[aria-label='Portal sections'] [aria-current='page']"), "current row");
  expect(current.textContent).toContain("People and access");
  expect(current.textContent).toContain("2");
  expect(root.querySelector(".portal-navtabs")?.closest("[hidden]")).toBeTruthy();
});

it("how many members there are is not something waiting: no count in the nav, and Admin stays closed", async () => {
  width.px = 900;
  await mount(session(vi.fn(), "home", { badges: { approvals: 0, catalog: 0, devices: 0, members: 12, invited: 1 } } as Partial<Session>));
  const admin = need([...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.startsWith("Admin")), "Admin row");
  expect(admin.getAttribute("aria-expanded")).toBe("false");
  expect(root.querySelector(".pt-count")).toBeNull();
});

it("the Admin row says what waits once: Approvals already counts the devices and catalog requests", async () => {
  width.px = 900;
  await mount(session(vi.fn(), "home", { badges: { approvals: 5, catalog: 1, devices: 1, members: 0, invited: 0 } } as Partial<Session>));
  const admin = need([...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.startsWith("Admin")), "Admin row");
  await act(() => admin.click());
  expect(admin.querySelector(".pt-count")?.textContent).toBe("5 waiting");
});

it("a nav item with one section has no tab strip", async () => {
  await mount(session(vi.fn(), "approvals"));
  expect(root.querySelector(".portal-navtabs")).toBeNull();
  expect(root.querySelector("main")?.textContent).toContain("approvals body");
});

it("an approver's Apps opens Catalog with no tab strip", async () => {
  width.px = 900;
  const go = vi.fn();
  await mount(session(go, "home", { role: "approver", isAdmin: false } as Partial<Session>));
  expect(navRows().map((b) => b.querySelector(".t")?.textContent)).toEqual(["Home", "Messages", "Projects", "People", "Library", "Requests", "Agent work", "Admin", "Overview", "Approvals", "Apps", "Activity"]);
  act(() => need(navRows().find((b) => b.textContent?.includes("Apps")), "Apps").click());
  expect(go).toHaveBeenCalledWith("catalog");
  render(null, root);
  await mount(session(go, "catalog", { role: "approver", isAdmin: false } as Partial<Session>));
  expect(root.querySelector(".portal-navtabs")).toBeNull();
  expect(navRows().find((b) => b.getAttribute("aria-current") === "page")?.textContent).toContain("Apps");
  expect(root.querySelector("main")?.textContent).toContain("catalog body");
});

it("the side nav opens an item at its first section and leaves the open item's tab alone", async () => {
  width.px = 900;
  const go = vi.fn();
  await mount(session(go, "devices"));
  // Fifteen items and the Admin row.
  expect(navRows()).toHaveLength(16);
  expect(navRows().find((b) => b.getAttribute("aria-current") === "page")?.textContent).toContain("People and access");
  act(() => need(navRows().find((b) => b.textContent?.includes("People and access")), "open item").click());
  expect(go).not.toHaveBeenCalled();
  act(() => need(navRows().find((b) => b.textContent?.includes("Library")), "Library").click());
  expect(go).toHaveBeenCalledWith("shared");
});

it("the footer says the view is up to date, with the server only as a tooltip", async () => {
  width.px = 900;
  await mount(session(vi.fn(), "home", { liveOn: true, portalHost: "portal.example.test" } as Partial<Session>));
  const foot = need(root.querySelector(".portal-navfoot"), "footer");
  expect(foot.textContent).toContain("Up to date");
  expect(foot.textContent).not.toContain("portal.example.test");
  expect(foot.getAttribute("title")).toBe("Connected to portal.example.test");
});

// ---- the folded Admin row and "Find a page" (wide pane).

const adminToggle = () => need(root.querySelector<HTMLButtonElement>("nav[aria-label='Sections'] button[aria-expanded]"), "Admin row");
const visibleRows = () => navRows().filter((b) => !b.closest("[hidden]")).map((b) => b.querySelector(".t")?.textContent);
const quiet = { badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 } } as Partial<Session>;

it("admin items sit behind one closed Admin row while nothing there waits", async () => {
  width.px = 900;
  const go = vi.fn();
  const { forgetFolds } = await import("./fold");
  forgetFolds();
  await mount(session(go, "home", quiet));
  expect(adminToggle().textContent).toContain("Admin");
  expect(adminToggle().getAttribute("aria-expanded")).toBe("false");
  expect(visibleRows()).toEqual(["Home", "Messages", "Projects", "People", "Library", "Requests", "Agent work", "Admin"]);
  // Closed, the items are still in the page (hidden), so links and tests that look them up by id still find them.
  expect(root.querySelector("#portal-navadmin-items")?.textContent).toContain("Approvals");
  act(() => adminToggle().click());
  expect(adminToggle().getAttribute("aria-expanded")).toBe("true");
  expect(visibleRows()).toContain("Approvals");
  act(() => need(navRows().find((b) => b.textContent?.includes("Approvals")), "Approvals").click());
  expect(go).toHaveBeenCalledWith("approvals");
  act(() => adminToggle().click());
  forgetFolds();
});

it("the Admin row opens by itself when something there waits, or an admin page is open", async () => {
  width.px = 900;
  const { forgetFolds } = await import("./fold");
  forgetFolds();
  await mount(session(vi.fn(), "home"));
  expect(adminToggle().getAttribute("aria-expanded")).toBe("true");
  render(null, root);
  await mount(session(vi.fn(), "policies", quiet));
  expect(adminToggle().getAttribute("aria-expanded")).toBe("true");
  forgetFolds();
});

it("a member sees no Admin row", async () => {
  width.px = 900;
  await mount(session(vi.fn(), "home", { role: "member", isAdmin: false, seesAdmin: false } as Partial<Session>));
  expect(root.querySelector("nav[aria-label='Sections'] button[aria-expanded]")).toBeNull();
});

it("Find a page finds a page by a plain word and opens it", async () => {
  width.px = 900;
  const go = vi.fn();
  await mount(session(go, "home", quiet));
  const field = need(root.querySelector<HTMLInputElement>("input[aria-label='Find a page']"), "find field");
  expect(field.type).toBe("search");
  act(() => { field.value = "invite"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const found = need(root.querySelector("ul[aria-label='Pages found']"), "results");
  expect(found.textContent).toContain("Members");
  expect(found.textContent).toContain("Admin · People and access");
  expect(root.querySelector("[aria-live='polite']")?.textContent).toMatch(/page/);
  act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(go).toHaveBeenCalledWith("members");
  act(() => { field.value = "zzz"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.textContent).toContain("No pages match");
  act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(root.querySelector<HTMLInputElement>("input[aria-label='Find a page']")?.value).toBe("");
});

it("the narrow list starts with Find a page", async () => {
  await mount(session());
  act(() => need(button("Back to all sections"), "Back").click());
  expect(root.querySelector("nav[aria-label='Portal sections'] input[aria-label='Find a page']")).toBeTruthy();
});

it("/ jumps to Find a page, but not while typing in another field", async () => {
  width.px = 900;
  await mount(session(vi.fn(), "home", quiet));
  const field = need(root.querySelector<HTMLInputElement>("input[aria-label='Find a page']"), "find field");
  expect(root.querySelector(".portal-find-key")?.textContent).toBe("/");
  document.body.appendChild(root);
  const other = document.createElement("input");
  document.body.appendChild(other);
  other.focus();
  other.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }));
  expect(document.activeElement).toBe(other);
  other.remove();
  const press = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
  document.body.dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(field);
  act(() => { field.value = "inv"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.querySelector(".portal-find-key")).toBeNull();
  root.remove();
});

it("Down and Up walk the pages found from the field", async () => {
  width.px = 900;
  const go = vi.fn();
  await mount(session(go, "home", quiet));
  document.body.appendChild(root);
  const field = need(root.querySelector<HTMLInputElement>("input[aria-label='Find a page']"), "find field");
  field.focus();
  act(() => { field.value = "a"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const rows = [...root.querySelectorAll<HTMLButtonElement>("ul[aria-label='Pages found'] button")];
  expect(rows.length).toBeGreaterThan(1);
  const key = (k: string) => act(() => { (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  key("ArrowDown");
  expect(document.activeElement).toBe(rows[0]);
  key("ArrowDown");
  expect(document.activeElement).toBe(rows[1]);
  key("ArrowUp"); key("ArrowUp");
  expect(document.activeElement).toBe(field);
  key("ArrowDown");
  act(() => rows[0].click());
  expect(go).toHaveBeenCalled();
  root.remove();
});

it("marks the part of a found page's name that matched", async () => {
  width.px = 900;
  await mount(session(vi.fn(), "home", quiet));
  const field = need(root.querySelector<HTMLInputElement>("input[aria-label='Find a page']"), "find field");
  act(() => { field.value = "MEMB"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const hit = need(root.querySelector("ul[aria-label='Pages found'] mark.portal-find-hit"), "marked match");
  expect(hit.textContent?.toLowerCase()).toBe("memb");
});

it("offers plain words to try when no page matches", async () => {
  width.px = 900;
  await mount(session(vi.fn(), "home", quiet));
  const field = need(root.querySelector<HTMLInputElement>("input[aria-label='Find a page']"), "find field");
  act(() => { field.value = "zzz"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const tip = need([...root.querySelectorAll<HTMLButtonElement>("button.portal-find-tip")].find((b) => b.textContent === "invite"), "invite tip");
  act(() => tip.click());
  expect(root.querySelector("ul[aria-label='Pages found']")?.textContent).toContain("Members");
});
