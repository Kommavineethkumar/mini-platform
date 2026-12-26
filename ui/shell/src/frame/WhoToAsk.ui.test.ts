// @vitest-environment happy-dom
// Who to ask, in the shell against a small stand-in for the Portal: writing the list, reading it, finding a topic in the command bar,
// and the new message in Portal. state/whoToAsk.e2e.test.ts does the same with two people on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { PORTAL_APP } from "../state/inboxLogic";
import { resetNewHereForTests } from "../state/newHereStore";
import { apps, contexts, eventTaps, layout, paletteOpen, status, toasts } from "../state/store";
import { resetShelfForTests } from "../state/teamShelf";
import { ASK_ID, askValue, type Topic } from "../state/whoToAsk";
import { askSheet, asks, openAsk, resetAskForTests, wireAsk } from "../state/whoToAskStore";
import { paletteCommands, runCommand } from "./commands";
import { NewHereCard } from "./NewHereCard";
import { WhoToAskDialog } from "./WhoToAskDialog";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ answers: {} as Record<string, unknown>, room: {} as Record<string, Entry>, seq: 0, reads: 0, down: false }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const refuse = (s: number) => new m.HostError(s, { code: s === 502 ? "upstream_error" : "forbidden", message: "no" } as never);
  // The core room `starters`, taking ops as the Portal does.
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    if (portal.down) throw refuse(502);
    if (!/\/starters(\/ops)?(\?|$)/.test(path)) return { head: 0, entries: {} };
    if (method === "GET") { portal.reads++; return { head: portal.seq, entries: structuredClone(portal.room) }; }
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (portal.room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      portal.seq++;
      if (op.op === "set") portal.room[op.id] = { value: op.value, seq: portal.seq, by: "u_me", at: Date.now() }; else delete portal.room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  return { ...m, req, api: { ...m.api, portal: async (_a: string, _m: string, path: string) => { await Promise.resolve(); const v = portal.answers[path.split("?")[0]]; if (v === 403) throw refuse(403); return structuredClone(v ?? {}); } } };
});

let root: HTMLElement;
const flush = (ms = 8) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };
const field = (label: string) => must(dialog()?.querySelector<HTMLInputElement>(`[aria-label="${label}"]`));
const type = async (label: string, v: string) => { await act(async () => { const el = field(label); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const choose = async (label: string, v: string) => { await act(async () => { const el = field(label); el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }); };
const rows = () => [...must(dialog()).querySelectorAll(".who-ask > li")].map((li) => li.querySelector(".who-ask-text")?.textContent);
const tree = (role = "member") => ({
  active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }],
}) as never;
const show = async (card = false) => { await act(async () => { render(h("div", {}, card && h(NewHereCard, { quiet: false }), h(WhoToAskDialog, {})), root); }); await flush(); };
const open = async (find?: string) => { await act(async () => { openAsk(undefined, find); }); await flush(); };
const put = (topics: Topic[], by = "u_asha", name = "Asha") => { portal.room[ASK_ID] = { value: askValue(topics, name), seq: ++portal.seq, by, at: Date.now() }; };
const asha = { id: "u_asha", name: "Asha" }, me = { id: "u_me", name: "Ben" };
const T: Topic[] = [{ id: "bill", topic: "Billing", note: "Invoices, the company card", who: asha }, { id: "acc", topic: "Access", who: me }];
const askRows = () => paletteCommands().filter((c) => c.name.startsWith("starter.ask:"));
const inFront = () => layout.value.items.map((i) => [i.appId, i.params]);

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetAskForTests(); resetNewHereForTests(); resetShelfForTests();
  Object.assign(portal, { room: {}, seq: 0, reads: 0, down: false });
  portal.answers = {
    "workspaces/ws": { workspace: { id: "ws", createdBy: "u_asha", description: "" } },
    "workspaces/ws/members": { members: [{ userId: "u_me", name: "Ben", role: "member" }, { userId: "u_asha", name: "Asha", role: "admin" }] },
    "orgs/org/members": { members: [{ userId: "u_me", name: "Ben", joinedAt: Date.now() - 864e5 }] },
  };
  status.value = "online" as never; toasts.value = []; layout.value = { mode: 1, items: [] } as never; paletteOpen.value = false;
  apps.value = [{ id: PORTAL_APP, enabled: true, scope: { kind: "local" }, manifest: { id: PORTAL_APP, name: "Portal", views: [{ id: "main", title: "Main", slots: ["pane"] }] } }] as never;
  contexts.value = tree();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); resetAskForTests(); });

describe("writing the list", () => {
  it("starts with empty rows where there is none, says what is missing, and keeps what was written", async () => {
    await show(); await open();
    expect(dialog()?.querySelector("h2,h1")?.textContent).toBe("Who to ask in Design");
    expect(must(button("Save the list")).disabled).toBe(true);
    await type("Topic 1", "Billing");
    await click(button("Save the list"));
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toContain("Choose who to ask about Billing.");
    expect(portal.room[ASK_ID]).toBeUndefined();
    await type("What else topic 1 covers", "Invoices");
    await choose("Who to ask about topic 1", "u_asha");
    expect(dialog()?.querySelector("[role=alert]")?.textContent ?? "").toBe("");
    await click(button("Save the list"));
    expect(dialog()).toBeNull();
    expect(portal.room[ASK_ID].value).toMatchObject({ v: 1, byName: "Ben", topics: [{ topic: "Billing", note: "Invoices", who: asha }] });
    // The notice takes it back.
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(portal.room[ASK_ID]).toBeUndefined();
    expect(toasts.value.at(-1)?.text ?? JSON.stringify(toasts.value.at(-1))).toContain("The list is as it was");
  });
  it("keeps what was typed when a teammate changed the list meanwhile, and the next save goes over theirs", async () => {
    put(T);
    await show(); await open(); await click(button("Change the list"));
    await type("Topic 1", "Money");
    put([T[1]]);
    await click(button("Save the list"));
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toContain("A teammate changed this list");
    expect(field("Topic 1").value).toBe("Money");
    await click(button("Save the list"));
    expect(portal.room[ASK_ID].value).toMatchObject({ topics: [{ topic: "Money" }, { topic: "Access" }] });
  });
  it("is taken away with its last topic", async () => {
    put([T[0]]);
    await show(); await open(); await click(button("Change the list"));
    await click(button("Take out topic 1"));
    await click(button("Take the list away"));
    expect(portal.room[ASK_ID]).toBeUndefined();
  });
});

describe("reading the list", () => {
  it("says who looks after what, and opens a new message in Portal", async () => {
    put(T);
    await show(); await open();
    expect(rows()).toEqual(["AccessYou", "BillingAshaInvoices, the company card"]);
    expect(dialog()?.textContent).toContain("Asha wrote this list.");
    await click(button("Write to Asha about Billing"));
    expect(askSheet.value).toBeNull();
    expect(inFront()).toMatchObject([[PORTAL_APP, { section: "messages", to: "Asha", at: expect.stringMatching(/^\d+$/) }]]);
  });
  it("offers no message without Portal, and no changes to somebody who may only look", async () => {
    apps.value = []; contexts.value = tree("viewer");
    put(T);
    await show(); await open();
    expect(rows().length).toBe(2);
    expect(button("Write to Asha about Billing")).toBeUndefined();
    const { activeTeamScope } = await import("../state/itemDiscussions");
    expect(!!button("Change the list")).toBe(activeTeamScope.value?.capabilities.canWrite);
  });
  it("offers a message to somebody who may only look, and none to a guest, whose messages the Portal would refuse", async () => {
    contexts.value = tree("viewer"); put(T);
    await show(); await open();
    expect(button("Write to Asha about Billing")).toBeDefined();
    await act(async () => { contexts.value = JSON.parse(JSON.stringify(tree("viewer")).replace('"role":"member"', '"role":"guest"')); }); await flush();
    expect(rows().length).toBe(2);
    expect(button("Write to Asha about Billing")).toBeUndefined();
  });
  it("says when somebody has left, but not when it could not read everybody", async () => {
    put([{ ...T[0], who: { id: "u_cal", name: "Cal" } }]);
    await show(); await open();
    expect(rows()).toEqual(["BillingCal is not in this team any moreInvoices, the company card"]);
    expect(button("Write to Cal about Billing")).toBeUndefined();
    await click(button("Close"));
    portal.answers["workspaces/ws/members"] = 403;
    await open();
    expect(rows()).toEqual(["BillingCalInvoices, the company card"]);
  });
  it("says so when the team cannot be reached, and tries again", async () => {
    put(T); portal.down = true;
    await show(); await open();
    expect(dialog()?.textContent).toContain("Mini could not read this workspace");
    portal.down = false;
    await click(button("Try again"));
    expect(rows().length).toBe(2);
  });
});

describe("finding it", () => {
  it("reads the list when the command bar opens, not before, and offers each topic of somebody else's", async () => {
    put(T);
    await act(async () => { wireAsk(); }); await flush();
    expect(portal.reads).toBe(0);
    await act(async () => { paletteOpen.value = true; }); await flush();
    expect(askRows()).toMatchObject([{ title: "Ask Asha about Billing", sub: "Invoices, the company card" }]);
    expect(askRows()[0].keywords).toEqual(expect.arrayContaining(["ask", "invoices", "card", "asha"]));
    await act(async () => { runCommand(askRows()[0].name); }); await flush();
    expect(paletteOpen.value).toBe(false);
    expect(inFront()).toMatchObject([[PORTAL_APP, { section: "messages", to: "Asha" }]]);
    // A teammate changes it: the rows follow.
    put([{ ...T[0], topic: "Money" }]);
    await act(async () => { for (const f of eventTaps) f({ type: "portal.collab.ops", target: { id: "core/starters" }, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" } } as never); }); await flush();
    expect(askRows().map((r) => r.title)).toEqual(["Ask Asha about Money"]);
  });
  it("opens the list at the topic when Portal is not here", async () => {
    apps.value = []; put(T);
    await show();
    await act(async () => { runCommand("starter.ask:bill"); }); await flush(); await flush();
    expect(rows()).toEqual(["BillingAshaInvoices, the company card"]);
    await type("Find a topic or a person", "zebra");
    expect(dialog()?.textContent).toContain("Nothing here is about “zebra”.");
  });
  it("is on the welcome of somebody new", async () => {
    put(T);
    await show(true); await flush(); await flush();
    expect(asks.value.length).toBe(2);
    expect(root.querySelector(".new-here-people")?.textContent).toContain("AshaAsk about Billing");
    await click(button("See who to ask", root.querySelector(".new-here")));
    expect(rows().length).toBe(2);
  });
});
