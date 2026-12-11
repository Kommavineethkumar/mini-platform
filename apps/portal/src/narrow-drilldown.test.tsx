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

const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
function need<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(name)) as HTMLButtonElement | undefined;

function session(go = vi.fn(), section = "home"): Session {
  return {
    account: "acct", role: "admin", isOperator: false, isAdmin: true, seesAdmin: true,
    org: { id: "org1", name: "Halcyon Works", role: "admin" }, me: { orgs: [{ id: "org1", name: "Halcyon Works", role: "admin" }] }, nav: { section, params: {} },
    badges: { approvals: 4, catalog: 0, devices: 0, members: 0, invited: 0 }, go, switchOrg: vi.fn(), portalHost: "", liveOn: false, liveAt: 0,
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
