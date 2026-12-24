// @vitest-environment happy-dom
// The request or listing an approver is reading stays the one the buttons decide. Before, with nothing picked, the page showed
// whatever stood first (requests in the order of what expires first), so one that arrived, or the shown one decided by someone
// else, put another in its place, right under the pointer on Allow once or Approve.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearPortalGetCache } from "./portal";
import { Approvals } from "./sections/Approvals";
import { ConfirmHost, ToastHost } from "./kitx";
import { SessionProvider, useBoot } from "./session";
import { GUARD_MS } from "@mini/kit";


const state = vi.hoisted(() => ({
  listings: [] as { id: string }[], devices: [] as unknown[], agent: [] as { id: string; [k: string]: unknown }[], project: [] as unknown[],
  posts: [] as { path: string; body: unknown }[], failListings: false, versions: [] as unknown[],
  heldAgentDecision: undefined as Promise<object> | undefined,
  checkAgent: undefined as (() => Promise<object>) | undefined,
  readProject: undefined as (() => unknown) | undefined,
  projectReads: 0,
}));

vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  const host = {
    ...real,
    hostStatus: async () => ({ portals: [] }),
    mini: {
      on: () => () => {},
      visible: true,
      onActive: (cb: (active: boolean) => void) => { cb(true); return () => {}; },
      activeInterval: () => () => {},
      ui: { island: () => {} },
      portal: {
        async request(_: string, method: string, path: string, body: unknown) {
          if (path === "/orgs/acme/members/other-reviewer") return { member: { userId: "other-reviewer", name: "Casey Reviewer" } };
          if (path === "/me") return { user: { id: "me", name: "Me" }, orgs: [{ id: "acme", name: "Acme", role: "admin", workspaces: [] }] };
          if (method === "POST") {
            state.posts.push({ path, body });
            if (path.startsWith("/agent-requests/") && state.heldAgentDecision) return state.heldAgentDecision;
            if (path.startsWith("/agent-requests/")) state.agent = state.agent.map((r) => (path.includes(`/${r.id}/`) ? { ...r, status: "allowed", decidedAt: Date.now() } : r));
            if (path.startsWith("/listings/")) state.listings = state.listings.filter((l) => !path.includes(`/${l.id}/`));
            return {};
          }
          if (path === "/agent-requests/uncertain" && state.checkAgent) return state.checkAgent();
          if (path.startsWith("/packages/") && path.endsWith("/versions")) return { versions: state.versions };
          if (path.startsWith("/listings/pending")) { if (state.failListings) throw { status: 500, message: "down" }; return { listings: state.listings }; }
          if (path.startsWith("/orgs/acme/agent-requests")) return { requests: state.agent };
          if (path === "/orgs/acme/devices") return { devices: state.devices };
          if (path.startsWith("/orgs/acme/joint-runs")) return { jointRuns: [] };
          if (path === "/orgs/acme/project-access-requests") {
            state.projectReads++;
            return state.readProject ? state.readProject() : { mine: [], toDecide: state.project };
          }
          if (path === "/orgs/acme/workspace-access") return { available: [], toDecide: [] };
          return {};
        },
      },
    },
  };
  return { ...host, mini: { ...host.mini, request: async (method: string, path: string, body?: unknown) => {
    const [, , , , account, ...route] = path.split("/");
    return host.mini.portal.request(decodeURIComponent(account), method, `/${route.join("/")}`, body);
  } } };
});

const root = document.createElement("div");
const findText = (t: string) => vi.waitFor(() => expect(root.textContent).toContain(t));
const buttons = (label: string) => [...root.querySelectorAll<HTMLElement>("button")].filter((b) => b.textContent?.trim() === label);
const press = (label: string) => act(() => { buttons(label).at(-1)?.click(); });
let goTo: ((params: Record<string, string>) => void) | undefined;
function Harness({ active = true, account = "acct" }: { active?: boolean; account?: string }) {
  const { boot } = useBoot(account, "acme", { section: "approvals", params: {} }, () => {});
  if (boot.state !== "ready") return null;
  goTo = (params) => boot.session.go("approvals", params);
  return h(SessionProvider, { session: boot.session }, active ? h(Approvals, {}) : null, h(ConfirmHost, {}), h(ToastHost, {}));
}
const listing = (id: string, name: string) => ({
  id, packageId: `pkg_${id}`, version: "0.1.0", name, status: "pending", availability: "available", requestedAt: Date.now() - 60_000,
  requestedBy: { id: "u_tom", name: "Tomasz Wren" }, scope: { kind: "workspace", id: "ws_p", name: "Platform" },
  scan: { ok: true, findings: [] }, sha256: "a".repeat(64), size: 2048, capabilities: [{ id: "net.fetch", hosts: ["api.example.com"] }],
});
beforeEach(() => {
  clearPortalGetCache();
  state.projectReads = 0; state.readProject = undefined;
  state.listings = [listing("l1", "Focus timer"), listing("l2", "Notes")];
  state.devices = [{ id: "d1", name: "Linux box", userId: "u_k", ownerName: "Kofi", os: "Linux", status: "pending", createdAt: 1 }, { id: "d2", name: "Old mac", userId: "u_k", status: "approved", createdAt: 1 }];
  state.agent = [{ id: "ar1", userId: "u_p", summary: "Send email", risk: "low", status: "pending", createdAt: Date.now(), expiresAt: Date.now() + 3_600_000 }];
  state.project = [];
  state.posts.length = 0; state.failListings = false; state.versions = []; state.heldAgentDecision = undefined; state.checkAgent = undefined;
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); });
const mount = () => act(() => render(h(Harness, { active: true }), root));

// The queue is oldest first: the smaller the number, the longer it has waited.
const ask = (id: string, inMin: number, over: object = {}) => ({ id, userId: "u_p", summary: `Ask ${id}`, risk: "low", status: "pending", createdAt: Date.now() - 3_600_000 + inMin * 1000, expiresAt: Date.now() + inMin * 60_000, ...over });
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const guard = () => act(async () => { await new Promise((r) => setTimeout(r, GUARD_MS + 40)); });
/** Something changed at the portal: every list on the page reads again. */
const reread = async () => { await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); }); await settle(); };
const shown = () => root.querySelector(".adm-queue-main h2")?.textContent;
const pick = async (text: string) => { await act(async () => { [...root.querySelectorAll<HTMLElement>('[role="listitem"] button, ul[aria-label="Listings"] button')].find((b) => b.textContent?.includes(text))?.click(); }); await settle(); };
const pressed = async (label: string) => { press(label); await settle(); };
const disabled = (label: string) => (buttons(label).at(-1) as HTMLButtonElement | undefined)?.disabled;

describe("the agent request being read", () => {
  beforeEach(() => { state.listings = []; state.devices = []; state.agent = [ask("a", 50), ask("b", 60), ask("c", 70)]; });
  const open = async () => { mount(); await findText("Ask a"); await settle(); };

  it("stays when one that expires sooner arrives, and Allow once decides it", async () => {
    await open();
    expect(shown()).toBe("Ask a");
    await guard();
    state.agent = [...state.agent, ask("new", 5)];
    await reread();
    expect(root.querySelector('[role="listitem"]')?.textContent).toContain("Ask new");
    expect(shown()).toBe("Ask a");
    await pressed("Allow once");
    expect(state.posts.map((p) => p.path)).toEqual(["/agent-requests/a/decide"]);
  });

  it("stays, with how it ended and no buttons, when another approver decides it, and the reason typed is not carried on", async () => {
    await open();
    state.agent = state.agent.map((r) => (r.id === "a" ? { ...r, status: "denied", decidedAt: Date.now() } : r));
    await reread();
    expect(shown()).toBe("Ask a");
    expect(buttons("Allow once")).toHaveLength(0);
    expect(buttons("Don't allow")).toHaveLength(0);
    await pick("Ask b");
    expect(shown()).toBe("Ask b");
  });

  it("is the one the widget asked for, also when the page was already open on another", async () => {
    await open();
    expect(shown()).toBe("Ask a");
    await act(async () => goTo?.({ id: "c" }));
    await settle();
    expect(shown()).toBe("Ask c");
    expect(state.posts).toEqual([]);
    await pick("Ask b");
    await reread();
    expect(shown()).toBe("Ask b");
  });

  it("gives way to no other request when the portal no longer lists it", async () => {
    await open();
    state.agent = state.agent.slice(1);
    await reread();
    expect(shown()).toBeUndefined();
    expect(root.textContent).toContain("Select a request");
  });

  it("stays when a listing arrives, the kind the page would open first", async () => {
    await open();
    state.listings = [listing("l1", "Focus timer")];
    await reread();
    await findText("4 waiting.");
    expect(shown()).toBe("Ask a");
  });

  it("with the last one gone, says nothing waits here and opens the filters when another kind does", async () => {
    state.agent = [ask("a", 50)];
    await open();
    state.agent = []; state.listings = [listing("l1", "Focus timer")];
    await reread();
    expect(root.textContent).toContain("Nothing waiting");
    expect(root.querySelector(".pt-queue-detail")).toBeNull();
    expect([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Filters")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("opens the next kind once the last one here is decided", async () => {
    state.agent = [ask("a", 50)];
    await open();
    state.listings = [listing("l1", "Focus timer")];
    await reread();
    expect(shown()).toBe("Ask a");
    await guard();
    await pressed("Allow once");
    await vi.waitFor(() => expect(root.querySelector(".pt-queue-detail")?.textContent).toContain("Focus timer"));
    expect(disabled("Approve")).toBe(true);
  });

  it("gives way to the next one once decided here, whose Allow once waits half a second", async () => {
    await open();
    await guard();
    await pressed("Allow once");
    await vi.waitFor(() => expect(shown()).toBe("Ask b"));
    expect(disabled("Allow once")).toBe(true);
    await pressed("Allow once");
    expect(state.posts).toHaveLength(1);
    state.agent = [...state.agent, ask("new", 5)];
    await reread();
    expect(shown()).toBe("Ask b");
    await guard();
    await pressed("Allow once");
    expect(state.posts.map((p) => p.path)).toEqual(["/agent-requests/a/decide", "/agent-requests/b/decide"]);
  });

  it("lets Allow once wait again when what it asks for changes in place, never for a read that changes nothing", async () => {
    await open();
    await guard();
    await reread();
    expect(disabled("Allow once")).toBe(false);
    state.agent = state.agent.map((r) => (r.id === "a" ? { ...r, summary: "Ask a, but more" } : r));
    await reread();
    expect(shown()).toBe("Ask a, but more");
    expect(disabled("Allow once")).toBe(true);
  });
});

describe("the listing being read", () => {
  beforeEach(() => { state.devices = []; state.agent = []; });
  const title = () => root.querySelector(".pt-queue-detail")?.textContent ?? "";

  it("stays when another arrives ahead of it, and Approve decides it", async () => {
    mount();
    await findText("Focus timer 0.1.0"); await settle(); await guard();
    state.listings = [listing("l0", "Newcomer"), ...state.listings];
    await reread();
    expect(title()).toContain("Focus timer");
    await pressed("Approve");
    expect(state.posts.map((p) => p.path)).toEqual(["/listings/l1/decide"]);
  });

  it("gives way to no other listing when someone else decides it", async () => {
    mount();
    await findText("Focus timer 0.1.0"); await settle();
    state.listings = state.listings.slice(1);
    await reread();
    expect(title()).toBe("");
    expect(root.textContent).toContain("Select a listing");
    await pick("Notes");
    expect(title()).toContain("Notes");
  });

  it("gives way to the next one once decided here, whose Approve waits half a second", async () => {
    mount();
    await findText("Focus timer 0.1.0"); await settle(); await guard();
    await pressed("Approve");
    await vi.waitFor(() => expect(title()).toContain("Notes"));
    expect(disabled("Approve")).toBe(true);
    await guard();
    expect(disabled("Approve")).toBe(false);
  });
});

describe("deciding from the keyboard", () => {
  const key = async (k: string, target: EventTarget = document.body, over: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...over });
    await act(async () => { target.dispatchEvent(e); });
    await settle();
    return e;
  };
  const dialog = () => root.querySelector('[role="dialog"]') ?? document.querySelector('[role="dialog"]');
  const reason = () => { const f = root.querySelector<HTMLInputElement>(".adm-queue-main input"); if (!f) throw new Error("Missing the reason"); return f; };
  const type = (words: string) => act(async () => { reason().value = words; reason().dispatchEvent(new Event("input", { bubbles: true })); });

  describe("for an agent's request", () => {
    beforeEach(() => { state.listings = []; state.devices = []; state.agent = [ask("a", 50), ask("b", 60), ask("c", 70)]; });
    const open = async () => { mount(); await findText("Ask a"); await settle(); };

    it("walks the queue with the arrows and stops at its ends", async () => {
      await open();
      expect(root.querySelector(".pt-queue-keys")?.textContent).toContain("Allow once");
      await key("ArrowDown");
      expect(shown()).toBe("Ask b");
      expect(document.activeElement?.textContent).toContain("Ask b");
      await key("ArrowDown"); await key("ArrowDown");
      expect(shown()).toBe("Ask c");
      await key("ArrowUp");
      expect(shown()).toBe("Ask b");
    });

    it("asks once on A, allows it, and brings the next one", async () => {
      await open();
      // Not before the half second that guards the button, and never while a key is held.
      await key("a");
      expect(dialog()).toBeNull();
      await guard();
      await key("a", document.body, { repeat: true });
      expect(dialog()).toBeNull();
      await key("a");
      expect(dialog()?.textContent).toContain("Allow this once?");
      expect(state.posts).toHaveLength(0);
      // While it asks, the keys belong to the question.
      await key("ArrowDown");
      expect(shown()).toBe("Ask a");
      await act(async () => { [...(dialog()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent === "Allow once")?.click(); });
      await settle();
      expect(state.posts).toEqual([{ path: "/agent-requests/a/decide", body: { decision: "allow" } }]);
      await vi.waitFor(() => expect(shown()).toBe("Ask b"));
    });

    it("goes to the reason on D, where Enter sends it and Esc goes back", async () => {
      await open();
      await key("d");
      expect(document.activeElement).toBe(reason());
      expect(root.textContent).toContain("Press Enter to send it");
      await key("Enter", reason());
      expect(state.posts).toHaveLength(0);
      await key("Escape", reason());
      expect(document.activeElement).not.toBe(reason());
      expect(root.textContent).not.toContain("Press Enter to send it");
      await key("d");
      // A letter typed in the reason is a letter.
      await key("a", reason());
      expect(dialog()).toBeNull();
      await type("Not this week");
      await key("Enter", reason());
      expect(state.posts).toEqual([{ path: "/agent-requests/a/decide", body: { decision: "deny", note: "Not this week" } }]);
      await vi.waitFor(() => expect(shown()).toBe("Ask b"));
      expect(reason().value).toBe("");
    });

    it("leaves Enter in the reason alone unless D brought the person there", async () => {
      await open();
      await act(async () => { reason().focus(); });
      await type("Fine by me");
      await key("Enter", reason());
      expect(state.posts).toHaveLength(0);
    });
  });

  it("does the same for a listing: arrows, A with a question, D with a reason", async () => {
    state.devices = []; state.agent = [];
    mount();
    await findText("Focus timer 0.1.0"); await settle();
    const title = () => root.querySelector(".pt-queue-detail")?.textContent ?? "";
    await key("ArrowDown");
    expect(title()).toContain("Notes");
    expect(document.activeElement?.textContent).toContain("Notes");
    await key("D");
    await type("Name the hosts it needs");
    await key("Enter", reason());
    expect(state.posts).toEqual([{ path: "/listings/l2/decide", body: { decision: "reject", note: "Name the hosts it needs" } }]);
    await vi.waitFor(() => expect(title()).toContain("Focus timer"));
    await guard();
    await key("a");
    expect(dialog()?.textContent).toContain("Approve Focus timer");
    await act(async () => { [...(dialog()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent === "Cancel")?.click(); });
    await settle();
    expect(state.posts).toHaveLength(1);
  });

  const marked = () => root.querySelector('.pt-queue-list [aria-current="true"]')?.textContent ?? "";
  const answer = async (label: string) => { await act(async () => { [...(dialog()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent === label)?.click(); }); await settle(); };

  it("does the same for devices, and asks before A or D counts", async () => {
    const device = (id: string, name: string, createdAt: number) => ({ id, name, userId: "u_k", ownerName: "Kofi", os: "Linux", status: "pending", createdAt });
    state.listings = []; state.agent = []; state.devices = [device("d1", "Linux box", 1), device("d2", "Spare Mac", 2)];
    mount();
    await findText("Linux box"); await settle();
    expect(root.querySelector(".pt-queue-keys")?.textContent).toContain("Deny");
    expect(marked()).toContain("Linux box");
    await key("ArrowDown");
    expect(marked()).toContain("Spare Mac");
    expect(document.activeElement?.textContent).toContain("Spare Mac");
    // Not before the half second that guards the button.
    await key("a");
    expect(dialog()).toBeNull();
    await guard();
    await key("a");
    expect(dialog()?.textContent).toContain("Approve Spare Mac?");
    expect(state.posts).toHaveLength(0);
    await answer("Approve");
    expect(state.posts).toEqual([{ path: "/orgs/acme/devices/d2/approve", body: undefined }]);
    await key("ArrowUp");
    await key("d");
    expect(dialog()?.textContent).toContain("Deny Linux box?");
    await answer("Deny device");
    expect(state.posts.at(-1)?.path).toBe("/orgs/acme/devices/d1/revoke");
  });

  it("does the same for people who want back into a project", async () => {
    const row = (id: string, name: string, createdAt: number) => ({ id, projectId: "p1", projectName: "Billing", requester: { userId: id, name }, createdAt });
    state.listings = []; state.agent = []; state.devices = []; state.project = [row("r1", "Sara", 1), row("r2", "Tomas", 2)];
    mount();
    await findText("Sara wants back into Billing"); await settle(); await guard();
    await key("a");
    expect(dialog()?.textContent).toContain("Let Sara back into Billing?");
    await answer("Cancel");
    expect(state.posts).toHaveLength(0);
    await key("ArrowDown");
    await key("D");
    expect(dialog()?.textContent).toContain("Deny Tomas's request?");
    await answer("Deny");
    expect(state.posts).toHaveLength(1);
    expect(state.posts[0]?.path).toContain("r2");
  });

  const side = () => root.querySelector<HTMLElement>('.adm-queue-main [aria-label="The chosen request"]');
  const inSide = (label: string) => [...(side()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === label);

  it("shows a device beside the list: who asks, since when, what they would get, and the two answers at the foot", async () => {
    const device = (id: string, name: string, createdAt: number) => ({ id, name, userId: "u_k", ownerName: "Kofi", os: "Linux", miniVersion: "1.4", status: "pending", createdAt });
    state.listings = []; state.agent = []; state.devices = [device("d1", "Linux box", Date.now() - 7_200_000), device("d2", "Spare Mac", Date.now() - 60_000)];
    mount();
    await vi.waitFor(() => expect(side()?.textContent).toContain("Linux box"));
    expect(side()?.textContent).toContain("Kofi asked");
    expect(side()?.textContent).toContain("Waiting 2 hours");
    expect(side()?.textContent).toContain("with the access they already have");
    // One pair of buttons on the page, not one in every row.
    expect([...root.querySelectorAll("button")].filter((b) => b.textContent === "Approve")).toHaveLength(1);
    await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".pt-queue-list button")].find((b) => b.textContent?.includes("Spare Mac"))?.click(); });
    expect(side()?.textContent).toContain("Spare Mac");
    await vi.waitFor(() => expect(inSide("Approve")?.disabled).toBe(false));
    await act(async () => { inSide("Approve")?.click(); });
    await vi.waitFor(() => expect(state.posts.map((p) => p.path)).toEqual(["/orgs/acme/devices/d2/approve"]));
  });

  it("shows a request to rejoin a project beside the list, and says what each answer means", async () => {
    state.listings = []; state.agent = []; state.devices = [];
    state.project = [{ id: "r1", projectId: "p1", projectName: "Billing", requester: { userId: "r1", name: "Sara" }, createdAt: Date.now() - 86_400_000 }];
    mount();
    await vi.waitFor(() => expect(side()?.textContent).toContain("Sara wants back into Billing"));
    expect(side()?.textContent).toContain("Sara rejoins Billing as a member.");
    expect(side()?.textContent).toContain("Sara stays out of Billing. They can ask again.");
    await act(async () => { inSide("Deny")?.click(); });
    expect(dialog()?.textContent).toContain("Deny Sara's request?");
    await answer("Deny");
    await vi.waitFor(() => expect(state.posts).toHaveLength(1));
  });
});
