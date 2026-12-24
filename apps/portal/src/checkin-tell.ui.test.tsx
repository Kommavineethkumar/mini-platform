// @vitest-environment happy-dom
// "Also say it in #launch" in the check-in dialog, over a pretend host: when it is there, what goes out and in which order, and a
// message that did not go.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";

type Sent = { body: string; attemptId: string; from: string };
type Answer = Error | { pending?: boolean };
const fx = vi.hoisted(() => ({
  log: [] as string[], sent: [] as { to: string; m: unknown }[], answers: [] as unknown[], late: [] as ((f: unknown) => void)[], kv: new Map<string, unknown>(),
  conversations: vi.fn(), receipt: vi.fn(), post: vi.fn(), at: vi.fn(), role: "member",
}));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request: async () => ({}) }, intents: { send: async () => ({}) }, messages: { at: fx.at } } }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: { visible: true, context: {}, kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, v); } } } }));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), getAccount: () => "acct", projectUpdates: async () => [], markProjectUpdateSeen: async () => ({}), milestones: async () => [], snapshots: async () => [], postProjectUpdate: fx.post }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", people: [], isAdmin: false, isOperator: false, role: fx.role, nav: { section: "projects", params: {} }, me: { user: { id: "me", name: "Asha" } },
  org: { id: "org_1", name: "Acme", role: fx.role, workspaces: [{ id: "ws_1", name: "Eng", role: "member", projects: [{ id: "prj_1", name: "Launch", role: "member" }] }] }, go: () => {}, nameOf: (id: string) => id,
}) }));
const { ProjectSheet } = await import("./sections/ProjectSheet");
const { rollupProjects } = await import("./projects");
const { ToastHost } = await import("./kitx");
const { forgetChoices } = await import("./choice");

const root = document.body.appendChild(document.createElement("div"));
const channel = (id: string, title: string, o: object = {}) => ({ id, org: "org_1", kind: "channel", title, scope: { kind: "project", id: "prj_1", workspaceId: "ws_1" }, members: ["user:me", "user:ben", "user:ana"], createdBy: "ben", createdAt: 1, head: 1, lastAt: 1, mine: [], unread: 0, ...o });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const text = () => document.body.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name);
const press = async (name: string, times = 1) => { const b = button(name); if (!b) throw new Error(`no ${name}: ${text()}`); await act(async () => { for (let i = 0; i < times; i++) b.click(); }); await settle(); };
const box = () => document.querySelector<HTMLInputElement>('input[type="checkbox"]');
const tick = async () => { await act(async () => { box()?.click(); }); await settle(); };
const write = async (words: string) => { const t = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Update"]'); if (!t) throw new Error("no box"); await act(async () => { t.value = words; t.dispatchEvent(new Event("input", { bubbles: true })); }); };
const mount = async () => {
  const row = rollupProjects({ workspaces: [{ id: "ws_1", name: "Eng", role: "member", projects: [{ id: "prj_1", name: "Launch", role: "member" }] }], tasks: [], meId: "me", today: "2026-12-24" })[0];
  if (!row) throw new Error("no project");
  await act(async () => { render([h(ProjectSheet, { row, initialTab: "updates", tasks: [], today: "2026-12-24", onClose: () => {}, onChanged: async () => {} }), h(ToastHost, null)], root); });
  await settle();
};
const open = async (list: unknown[] = [channel("c1", "launch")]) => { fx.conversations.mockResolvedValue(list); await mount(); await press("Post the first check-in"); await write("Waiting on legal"); };
const BODY = "On track: Waiting on legal\n\nIt is in Portal, under Projects. Reference: mini-item:project/prj_1";
const sent = () => fx.sent.map((x) => x.m as Sent);

beforeEach(() => {
  Object.assign(fx, { log: [], sent: [], answers: [], late: [], role: "member" }); fx.kv.clear(); forgetChoices();
  fx.post.mockImplementation(async () => { fx.log.push("check-in"); return {}; });
  fx.at.mockReturnValue({ conversations: fx.conversations, open: (to: string) => ({
    subscribe: (type: string, f: (x: unknown) => void) => { if (type === "error") fx.late.push(f); return () => {}; }, close: () => {}, sendReceipt: fx.receipt,
    send: async (m: Sent) => { fx.log.push("message"); fx.sent.push({ to, m }); const a = (fx.answers.shift() ?? {}) as Answer; if (a instanceof Error) throw a; return { ...m, clientId: m.attemptId, ...a }; },
  }) });
});
afterEach(async () => { await act(async () => { render(null, root); }); vi.clearAllMocks(); });

it("draws nothing without a channel, when the channels cannot be read, and for someone who may not write", async () => {
  await open([channel("c1", "launch", { members: ["user:ben"] }), channel("c2", "other", { scope: { kind: "workspace", id: "ws_1" } })]);
  expect(box()).toBeNull();
  await act(async () => { render(null, root); });
  await open();
  expect(box()).not.toBeNull();
  await act(async () => { render(null, root); });
  fx.conversations.mockRejectedValue(new Error("offline"));
  await mount(); await press("Post the first check-in");
  expect(box()).toBeNull();
  expect(text()).not.toMatch(/channel|offline/i);
  await write("Fine"); await press("Post check-in");
  expect(fx.log).toEqual(["check-in"]);
});

it("is off, says who sees it, and sends nothing without the tick", async () => {
  await open();
  expect(fx.at).toHaveBeenCalledWith({ account: "acct", org: "org_1" });
  expect(box()?.checked).toBe(false);
  expect(text()).toContain("Also say it in #launch");
  expect(text()).toContain("Its 3 members see it as a message from you.");
  await press("Post check-in");
  expect(fx.log).toEqual(["check-in"]);
  expect(text()).toContain("Posted a check-in for Launch");
  expect(text()).not.toContain("#launch");
});

it("posts the check-in first, then one message, however often it is pressed", async () => {
  await open();
  await tick();
  await press("Post check-in", 3);
  expect(fx.log).toEqual(["check-in", "message"]);
  expect(fx.sent).toEqual([{ to: "c1", m: { body: BODY, attemptId: expect.any(String), from: "user:me" } }]);
  expect(text()).toContain("Posted a check-in for Launch and said it in #launch");
  expect(button("Post check-in")).toBeUndefined();
});

it("says nothing in the channel when the check-in was not posted", async () => {
  fx.post.mockRejectedValue(new MiniApiError("forbidden", "Not yours.", 403));
  await open();
  await tick(); await press("Post check-in");
  fx.post.mockRejectedValue(new MiniApiError("timeout", "Took too long.", 408));
  await press("Post check-in");
  expect(text()).toContain("Portal did not confirm this check-in.");
  expect(fx.sent).toEqual([]);
});

it("offers a choice of several, and picking one is not a tick", async () => {
  await open([channel("c1", "launch", { lastAt: 5 }), channel("c2", "launch-design", { members: ["user:me"] })]);
  const select = () => { const el = document.querySelector<HTMLSelectElement>('select[aria-label="Channel"]'); if (!el) throw new Error("no select"); return el; };
  expect([...select().options].map((o) => o.textContent)).toEqual(["#launch", "#launch-design"]);
  await act(async () => { select().value = "c2"; select().dispatchEvent(new Event("change", { bubbles: true })); });
  expect(box()?.checked).toBe(false);
  expect(text()).toContain("You are its only member so far.");
  await tick(); await press("Post check-in");
  expect(fx.sent.map((x) => x.to)).toEqual(["c2"]);
});

it("remembers the tick for this project on this device, and not for a channel that is gone", async () => {
  await open([channel("c1", "launch", { lastAt: 5 }), channel("c2", "design")]);
  await tick();
  expect([...fx.kv]).toEqual([["portal.choice.checkin-tell.acct.org_1.me.prj_1", "c1"]]);
  await act(async () => { render(null, root); }); forgetChoices();
  await open();
  expect(box()?.checked).toBe(true);
  await act(async () => { render(null, root); }); forgetChoices();
  await open([channel("c2", "design")]);
  expect(box()?.checked).toBe(false);
  await press("Post check-in");
  expect(fx.sent).toEqual([]);
});

it("keeps the check-in when the message fails, says so, and Try again sends only the message", async () => {
  fx.answers = [new MiniApiError("forbidden", "You can read conversations here but not start or write in them.", 403), new MiniApiError("rate_limited", "Slow down.", 409), {}];
  await open();
  await tick(); await press("Post check-in");
  expect(text()).toContain("Your check-in is posted");
  expect(text()).toContain("It was not said in #launch.");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("You can read conversations here");
  await press("Try again");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Slow down.");
  await press("Try again", 2);
  expect(fx.log).toEqual(["check-in", "message", "message", "message"]);
  expect(new Set(sent().map((m) => m.body))).toEqual(new Set([BODY]));
  expect(text()).toContain("Said in #launch");
  expect(button("Try again")).toBeUndefined();
});

it("asks the Portal about a try with no clear answer before it sends another", async () => {
  const lost = () => new MiniApiError("internal", "The connection was lost.", 522);
  fx.answers = [lost()];
  await open();
  await tick(); await press("Post check-in");
  fx.receipt.mockRejectedValueOnce(lost());
  await press("Try again");
  expect(text()).toContain("It was not said in #launch.");
  fx.receipt.mockResolvedValueOnce({ messageId: "m1" });
  await press("Try again");
  expect(fx.receipt.mock.calls).toEqual(Array(2).fill([sent()[0]?.attemptId, "user:me"]));
  expect(sent()).toHaveLength(1);
  expect(text()).toContain("Said in #launch");
});

it("sends it once more when the Portal has no such message", async () => {
  fx.answers = [new MiniApiError("internal", "The connection was lost.", 522), {}];
  fx.receipt.mockResolvedValue(undefined);
  await open();
  await tick(); await press("Post check-in"); await press("Try again");
  expect(new Set(sent().map((m) => m.attemptId)).size).toBe(2);
  expect(text()).toContain("Said in #launch");
});

it("says that a message waits, and offers it again when it is refused later", async () => {
  fx.answers = [{ pending: true }, {}];
  await open();
  await tick(); await press("Post check-in");
  expect(text()).toContain("Posted a check-in for Launch. Waiting for the connection. Mini says it in #launch as soon as it can.");
  expect(fx.sent).toHaveLength(1);
  await act(async () => { fx.late[0]?.({ clientId: sent()[0]?.attemptId, conversation: "c1", error: new MiniApiError("not_found", "This channel is gone.", 404) }); });
  expect(text()).toContain("Your check-in is posted, but it was not said in #launch. This channel is gone.");
  await press("Try again");
  expect(fx.log).toEqual(["check-in", "message", "message"]);
  expect(text()).toContain("Said in #launch");
});

it("holds both back when the text looks like a secret", async () => {
  await open();
  await write("token ghp_0123456789abcdefghijABCDEFGHIJ012345");
  await tick(); await press("Post check-in");
  expect(fx.log).toEqual([]);
  expect(text()).toContain("This looks like it contains a password, token or key.");
});

it("says a check-in's message even when the person has left, and then in a toast", async () => {
  fx.answers = [new MiniApiError("not_found", "This channel is gone.", 404)];
  let posted = () => {};
  fx.post.mockImplementation(() => new Promise((ok) => { posted = () => ok({}); }));
  await open();
  await tick(); await press("Post check-in");
  await act(async () => { render(h(ToastHost, null), root); });
  await act(async () => { posted(); });
  await settle();
  expect(fx.sent).toHaveLength(1);
  expect(text()).toContain("Your check-in is posted, but it was not said in #launch. This channel is gone.");
});
