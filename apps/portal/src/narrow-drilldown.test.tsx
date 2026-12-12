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
  expect([...nav.querySelectorAll("h2")].map((x) => x.textContent)).toEqual(["Halcyon Works", "Admin"]);
  expect(root.querySelector(".portal-topbar h1")?.textContent).toBe("Halcyon Works");
  // The open section stays mounted, hidden, so going back to it keeps its place.
  expect((root.querySelector("main") as HTMLElement).hidden).toBe(true);
  expect(nav.querySelector("[aria-current='page']")?.textContent).toContain("Home");
  expect(nav.textContent).toContain("4");
  const approvals = need([...nav.querySelectorAll("button")].find((b) => b.textContent?.includes("Approvals")), "Approvals row");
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
  const rows = [...need(root.querySelector("nav[aria-label='Portal sections']"), "list").querySelectorAll("li")].map((li) => li.querySelector(".t, [class*='title']")?.textContent ?? li.textContent);
  expect(rows).toHaveLength(15);
  for (const label of ["Library", "Agent work", "People and access", "Apps", "Activity"]) expect(rows.some((r) => r?.includes(label)), label).toBe(true);
  for (const label of ["Knowledge", "Devices", "Offboarding", "App settings"]) expect(rows.some((r) => r?.includes(label)), label).toBe(false);
});

it("a section inside a nav item marks the item and shows its tabs; the bar names the item", async () => {
  const go = vi.fn();
  await mount(session(go, "devices", { badges: { approvals: 0, catalog: 0, devices: 2, members: 3, invited: 0 } } as Partial<Session>));
  expect(root.querySelector(".portal-topbar h1")?.textContent).toBe("People and access");
  expect(root.querySelector(".portal-navtabs [role='tablist']")?.getAttribute("aria-label")).toBe("People and access");
  expect(tabs().map((t) => t.textContent)).toEqual(["Members3, 3 waiting", "Offboarding", "Groups and roles", "Devices2, 2 waiting"]);
  expect(tabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent).toContain("Devices");
  expect(root.querySelector("main")?.getAttribute("aria-label")).toBe("Devices");
  expect(root.querySelector("main")?.textContent).toContain("devices body");
  act(() => need(tabs().find((t) => t.textContent?.startsWith("Members")), "Members tab").click());
  expect(go).toHaveBeenCalledWith("members");
  // The item's badge is its sections' counts added up, and the item is the current row of the list.
  act(() => need(button("Back to all sections"), "Back").click());
  const current = need(root.querySelector("nav[aria-label='Portal sections'] [aria-current='page']"), "current row");
  expect(current.textContent).toContain("People and access");
  expect(current.textContent).toContain("5");
  expect(root.querySelector(".portal-navtabs")?.closest("[hidden]")).toBeTruthy();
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
  expect(navRows().map((b) => b.querySelector(".t")?.textContent)).toEqual(["Home", "Messages", "Projects", "People", "Library", "Requests", "Agent work", "Overview", "Approvals", "Apps", "Activity"]);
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
  expect(navRows()).toHaveLength(15);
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
