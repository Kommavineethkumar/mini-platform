// @vitest-environment happy-dom
// The Portal from the keyboard alone: focus stays near a row or a button that goes away (focusKeeper.ts), the drill-down of a
// narrow pane takes focus with it, and Messages' list and the network map are one Tab stop with arrow keys.
import { readFileSync } from "node:fs";
import { h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFocusKeeper } from "./focusKeeper";
import type { NetPerson, NetworkData } from "./network";
import { NetworkCanvas } from "./sections/Network";
import type { Session } from "./session";

const width = vi.hoisted(() => ({ px: 500 }));
vi.mock("./kitx", async (orig) => ({ ...(await orig<typeof import("./kitx")>()), useWidth: () => [() => {}, width.px] }));
vi.mock("./sections/Home", () => ({ Home: () => h("section", null, "home body") }));
vi.mock("./host", async (orig) => {
  const conv = (id: string, title: string) => ({ id, org: "org1", kind: "channel", title, scope: { kind: "org", id: "org1" }, members: ["user:amy", "user:bea"], createdBy: "amy", createdAt: 1, head: 0, lastAt: 1, mine: [{ address: "user:amy", readSeq: 0, unread: 0 }], unread: 0 });
  const convs = ["one", "two", "three"].map((t) => conv(t, t));
  const messages = {
    conversations: async () => convs, get: async (id: string) => ({ ...convs.find((c) => c.id === id), names: {} }),
    open: (id: string) => ({ id, history: async () => [], subscribe: () => () => {}, markRead: async () => {}, close: () => {} }),
    mail: { inbox: async () => [] }, pending: async () => [], flush: async () => {}, at: () => messages,
  };
  const mini = { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: () => () => {} };
  return { ...(await orig<typeof import("./host")>()), mini };
});
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()), people: async () => [],
  orgFederation: async () => ({ portal: { enabled: false, host: "" }, policy: { enabled: false, allow: [], deny: [] }, canEdit: false }),
}));

const root = document.createElement("div");
const settle = async (ms = 0) => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const need = <T,>(v: T | null | undefined, what = "element"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const key = (k: string) => act(() => { need(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
/** What a browser does to a focused control that is turned off: it loses focus (happy-dom leaves it there). */
const drop = (el: HTMLElement) => { el.removeAttribute("disabled"); el.blur(); el.setAttribute("disabled", ""); };
const button = (name: string) => need([...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(name)), name);

beforeEach(() => { document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("focus keeper", () => {
  let stop = () => {};
  beforeEach(() => { stop = installFocusKeeper(document.body); });
  afterEach(() => stop());

  function People({ busyMs }: { busyMs?: number }) {
    const [rows, setRows] = useState(["ada", "bo", "cy"]);
    const [asking, setAsking] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const remove = (r: string) => setRows((x) => x.filter((y) => y !== r));
    return (
      <main>
        <table><tbody>{rows.map((r) => <tr key={r}><td><button type="button" aria-label={`Edit ${r}`}>Edit</button><button type="button" aria-label={`Remove ${r}`} onClick={() => (busyMs ? setAsking(r) : remove(r))}>Remove</button></td></tr>)}</tbody></table>
        <button type="button" disabled={busy} onClick={() => { setBusy(true); setTimeout(() => setBusy(false), 30); }}>Refresh</button>
        {asking && <div role="dialog" aria-modal="true" tabIndex={-1}><button type="button" onClick={() => { setAsking(null); button(`Remove ${asking}`).focus(); setTimeout(() => remove(asking), busyMs); }}>Yes</button></div>}
      </main>
    );
  }

  it("moves to the same button of the next row when a row is removed, and to the section when none is left", async () => {
    act(() => render(<People />, root));
    act(() => button("Remove ada").focus());
    act(() => button("Remove ada").click());
    await settle(5);
    expect(document.activeElement).toBe(button("Remove bo"));
    act(() => button("Remove cy").focus());
    act(() => button("Remove cy").click());
    await settle(5);
    expect(document.activeElement).toBe(button("Remove bo"));
    act(() => button("Remove bo").click());
    await settle(5);
    expect(document.activeElement).toBe(root.querySelector("main"));
  });

  it("does so when the row goes a moment after its confirm dialog gave focus back", async () => {
    act(() => render(<People busyMs={20} />, root));
    act(() => button("Remove bo").focus());
    act(() => button("Remove bo").click());
    act(() => { button("Yes").focus(); button("Yes").click(); });
    expect(document.activeElement).toBe(button("Remove bo"));
    await settle(20);
    expect(document.activeElement).toBe(button("Remove cy"));
  });

  it("gives focus back to a button that was off while it worked, unless the person went elsewhere", async () => {
    act(() => render(<People />, root));
    const off = async (then: () => void) => {
      act(() => button("Refresh").focus());
      act(() => button("Refresh").click());
      act(() => { drop(button("Refresh")); then(); });
      await settle(15);
    };
    await off(() => {});
    expect(document.activeElement).toBe(button("Refresh"));
    await off(() => button("Edit bo").focus());
    expect(document.activeElement).toBe(button("Edit bo"));
    await off(() => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(document.activeElement).toBe(document.body);
  });

  it("is on in the Portal", () => {
    expect(readFileSync("src/main.tsx", "utf8")).toContain("installFocusKeeper(document.body)");
  });
});

function session(over: Partial<Session> = {}): Session {
  return {
    account: "acct", role: "admin", isOperator: false, isAdmin: true, seesAdmin: true, people: [],
    org: { id: "org1", name: "Halcyon Works", role: "admin", workspaces: [] }, me: { user: { id: "amy", name: "Amy" }, orgs: [{ id: "org1", name: "Halcyon Works", role: "admin" }] },
    nav: { section: "home", params: {} }, badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, go: vi.fn(), switchOrg: vi.fn(), portalHost: "", liveOn: false, liveAt: 0, ...over,
  } as unknown as Session;
}

it("takes focus along the drill-down of a narrow pane: Back lands on the open page's row, a row on the page's Back", async () => {
  const { Shell } = await import("./app");
  const { SessionProvider } = await import("./session");
  const s = session();
  act(() => render(<SessionProvider session={s}><Shell session={s} pendingSection={null} clearPending={() => {}} /></SessionProvider>, root));
  await settle();
  const back = () => need(root.querySelector<HTMLElement>(".portal-drill-back"), "Back");
  const press = (el: HTMLElement) => { act(() => el.focus()); act(() => el.click()); };
  press(back());
  expect(document.activeElement).toBe(root.querySelector(".portal-drill [aria-current='page']"));
  const admin = need([...root.querySelectorAll<HTMLElement>(".portal-drill button")].find((b) => b.textContent?.startsWith("Admin")), "Admin row");
  press(admin);
  expect(document.activeElement).toBe(root.querySelector(".portal-drill-list button"));
  press(back());
  expect(document.activeElement?.textContent).toMatch(/^Admin/);
  press(need(root.querySelector<HTMLElement>(".portal-drill [aria-current='page']"), "Home row"));
  expect(document.activeElement).toBe(back());
}, 60_000);

it("keeps Messages' conversations to one Tab stop that follows the arrows", async () => {
  width.px = 1000;
  const { Messages } = await import("./sections/Messages");
  const { SessionProvider } = await import("./session");
  await act(async () => { render(<SessionProvider session={session({ nav: { section: "messages", params: {} } } as Partial<Session>)}><Messages /></SessionProvider>, root); });
  await settle();
  const rows = () => [...root.querySelectorAll<HTMLElement>(".msg-row")];
  const stops = () => rows().map((r) => r.tabIndex);
  expect(stops()).toEqual([0, -1, -1]);
  act(() => rows()[0]?.focus());
  key("ArrowDown");
  expect(document.activeElement).toBe(rows()[1]);
  expect(stops()).toEqual([-1, 0, -1]);
}, 60_000);

it("moves over the network map with the arrows from one Tab stop", async () => {
  const person = (userId: string, managerUserId: string | null = null) => ({ userId, name: userId, email: `${userId}@acme.test`, title: null, role: "member", managerUserId, teams: [], joinedAt: null }) as NetPerson;
  const data: NetworkData = { generatedAt: 1, canManage: false, viewerUserId: null, people: [person("ada"), person("bo", "ada"), person("cy", "ada")], bots: [], links: [] };
  await act(() => render(<NetworkCanvas data={data} selected={null} onSelect={vi.fn()} onReassign={vi.fn(async () => {})} onOpenTask={vi.fn()} filter="all" query="" />, root));
  const nodes = () => [...root.querySelectorAll<HTMLElement>(".net-node")];
  expect(nodes().filter((n) => n.tabIndex === 0)).toHaveLength(1);
  act(() => need(nodes().find((n) => n.tabIndex === 0)).focus());
  // Every node is reached: back to the first, then forward through all of them.
  for (let i = 0; i < 3; i++) key("ArrowLeft");
  const seen = new Set([document.activeElement]);
  for (let i = 0; i < 2; i++) { key("ArrowRight"); seen.add(document.activeElement); }
  expect(seen.size).toBe(3);
  expect(nodes().find((n) => n.tabIndex === 0)).toBe(document.activeElement);
});

it("draws a focus ring on the floor plan's rooms, people and rules", () => {
  const css = readFileSync("src/sections/floor.css", "utf8");
  // `outline: <colour>` alone resets the style to none, so nothing is drawn.
  expect(css).not.toMatch(/outline:\s*var\(--focus-ring\)/);
  for (const part of ["floor-fixture", "floor-chip"]) expect(css).toMatch(new RegExp(`\\.${part}:focus-visible \\{ outline: var\\(--bw-strong\\) solid var\\(--focus-ring\\)`));
});

it("leaves focus alone while the person is in the shell round the Portal", async () => {
  const stop = installFocusKeeper(document.body);
  const away = vi.spyOn(document, "hasFocus");
  try {
    act(() => render(<main><ul><li><button type="button">One</button></li><li><button type="button">Two</button></li></ul></main>, root));
    act(() => button("One").focus());
    away.mockReturnValue(false);
    act(() => render(<main><ul><li><button type="button" key="two">Two</button></li></ul></main>, root));
    await settle(5);
    expect(document.activeElement).toBe(document.body);
  } finally { away.mockRestore(); stop(); }
});
