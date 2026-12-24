// @vitest-environment happy-dom
// "Send to a teammate…" and what its message shows in Messages, over a pretend host.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatMessage, Conversation } from "@mini/types";

type Sent = { body: string; attemptId?: string };
const w = vi.hoisted(() => ({ members: [] as string[], sent: [] as unknown[], made: [] as unknown[], end: null as null | ((how: "ok" | "wait" | Error) => void), errors: [] as ((f: unknown) => void)[] }));
vi.mock("@mini/sdk", async original => ({ ...await original<object>(), mini: { context: {}, visible: true, messages: { at: () => ({
  create: async (o: unknown) => { w.made.push(o); return { id: "c1" }; },
  open: () => ({ subscribe: (t: string, f: (x: unknown) => void) => { if (t === "error") w.errors.push(f); return () => {}; }, close() {},
    send: (m: Sent) => { w.sent.push(m); return new Promise((ok, no) => { w.end = how => (how instanceof Error ? no(how) : ok(how === "ok" ? { id: "m1", ...m } : { pending: true, clientId: m.attemptId, ...m })); }); } }),
}) } } }));
vi.mock("./portal", async original => ({
  ...await original<object>(),
  people: async () => [{ userId: "u1", name: "Uma" }, { userId: "u2", name: "Ben" }, { userId: "u3", name: "Vic" }],
  scopeMembers: async (kind: string) => (kind === "project" ? w.members : ["u1"]).map(userId => ({ userId, name: userId, email: "", role: "member" })),
}));
const { SendTo, SentCard, maySend } = await import("./sections/SendTo");
const { SessionProvider } = await import("./session");
const { ToastHost } = await import("./kitx");
const { GOT_IT, sendBody } = await import("./sendTo");

const go = vi.fn(), onClose = vi.fn();
const session = (role = "member") => ({ account: "acct", me: { user: { id: "u1", name: "Uma", email: "u@x" }, orgs: [] }, role, isOperator: false, people: [], nameOf: () => "Someone",
  org: { id: "org1", name: "Acme", role, workspaces: [{ id: "ws1", name: "Studio", role: "member", projects: [{ id: "prj_1", name: "Launch", role: "member" }] }] }, nav: { section: "projects", params: {} }, go }) as never;
const item = (id = "prj_1") => ({ kind: "project" as const, id, title: "Launch", workspaceId: "ws1", projectId: id });
const root = document.body.appendChild(document.createElement("div"));
const show = async (what: unknown, role?: string) => { await act(async () => { render(h(SessionProvider, { session: session(role), children: [what, h(ToastHost, null)] as never }), root); }); };
const all = () => [...document.querySelectorAll<HTMLButtonElement>("button, [role=option]")];
const button = (name: string) => all().find(b => (b.getAttribute("aria-label") ?? b.textContent)?.trim() === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name}: ${all().map(x => x.textContent).join(" | ")}`); await act(async () => { b.click(); }); };
const choose = async (name: string) => {
  await vi.waitFor(() => expect(document.querySelector(".mini-listbox")).toBeTruthy());
  await act(async () => { document.querySelector<HTMLButtonElement>(".mini-listbox")?.click(); });
  const row = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(o => o.querySelector(".t")?.textContent === name);
  if (!row) throw new Error(`no ${name} in the list`);
  await act(async () => { row.click(); });
};
const type = async (text: string) => { const t = document.querySelector("textarea"); if (!t) throw new Error("no note"); await act(async () => { t.value = text; t.dispatchEvent(new Event("input", { bubbles: true })); }); };

beforeEach(() => { Object.assign(w, { members: ["u1", "u2"], sent: [], made: [], end: null, errors: [] }); go.mockClear(); onClose.mockClear(); });
afterEach(async () => { await act(async () => { render(null, root); }); });

it("lists only who can open it, says who gets it before the press, and sends one message however often it is pressed", async () => {
  await show(h(SendTo, { item: item(), onClose }));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Vic is not listed: this person cannot open this project."));
  expect(button("Send")?.disabled).toBe(true);
  await choose("Ben");
  expect(document.body.textContent).toContain("Ben gets this as a direct message from you. It does not change who can open it.");
  await type("Before noon please");
  const send = button("Send to Ben");
  await act(async () => { send?.click(); send?.click(); });
  await vi.waitFor(() => expect(w.sent).toHaveLength(1));
  expect(w.made).toEqual([{ kind: "dm", members: ["user:u2"] }]);
  expect((w.sent[0] as Sent).body).toBe(sendBody(item(), "Before noon please"));
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { w.end?.("ok"); });
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(document.body.textContent).toContain("Sent to Ben");
  await press("Open messages");
  expect(go).toHaveBeenCalledWith("messages", { conversation: "c1" });
});

it("keeps the person and the note when a send fails, also after the box was closed, and never says it was sent", async () => {
  await show(h(SendTo, { item: item("prj_fail"), onClose }));
  await choose("Ben"); await type("Look at row two");
  await press("Send to Ben");
  await vi.waitFor(() => expect(w.end).toBeTruthy());
  await act(async () => { w.end?.(new Error("The Portal is busy.")); });
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("Not sent."));
  expect(document.body.textContent).not.toContain("Sent to Ben");
  expect(onClose).not.toHaveBeenCalled();
  await show(null);
  await show(h(SendTo, { item: item("prj_fail"), onClose }));
  await vi.waitFor(() => expect(button("Send to Ben")?.disabled).toBe(false));
  expect(document.querySelector("textarea")?.value).toBe("Look at row two");
});

it("sends nothing to somebody who lost access while the box was open", async () => {
  await show(h(SendTo, { item: item("prj_race"), onClose }));
  await choose("Ben");
  w.members = ["u1"];
  await press("Send to Ben");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Ben can no longer open this. Nothing was sent."));
  expect([w.made, w.sent]).toEqual([[], []]);
  expect(document.body.textContent).toContain("Nobody else can open this project yet");
});

it("says that a message waits for the connection, and tells when it is refused later", async () => {
  await show(h(SendTo, { item: item("prj_wait"), onClose }));
  await choose("Ben");
  await press("Send to Ben");
  await vi.waitFor(() => expect(w.end).toBeTruthy());
  await act(async () => { w.end?.("wait"); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Waiting for the connection. Mini sends it to Ben as soon as it can."));
  const clientId = (w.sent[0] as Sent).attemptId;
  await act(async () => { for (const f of w.errors) f({ clientId, error: new Error("You left") }); });
  expect(document.body.textContent).toContain("Your message to Ben was not sent.");
});

it("is not offered to a guest, who cannot start a message, nor for something without a Portal id", () => {
  expect([maySend(session(), item()), maySend(session("guest"), item()), maySend(session(), item("p1"))]).toEqual([true, false, false]);
});

const conv = { id: "c1", kind: "dm", members: ["user:u1", "user:u2"] } as unknown as Conversation, names = { "user:u2": "Ben" };
const msg = (from: string, o: object = {}) => ({ id: "m1", conversation: "c1", seq: 1, from, body: sendBody(item()), mentions: [], hops: 0, at: 1, ...o }) as ChatMessage;
const card = (m: ChatMessage, items: ChatMessage[], o: object = {}) => h(SentCard, { m, items, conv, me: "user:u1", names, onGotIt: async () => true, ...o });
const reply = (from: string) => msg(from, { id: "r", body: GOT_IT, replyTo: "m1" });

it("gives the receiver Open and Got it, once, and then says they have it", async () => {
  let done: (ok: boolean) => void = () => {};
  const onGotIt = vi.fn(() => new Promise<boolean>(ok => { done = ok; }));
  const m = msg("user:u2");
  await show(card(m, [m], { onGotIt }));
  await press("Open project");
  expect(go).toHaveBeenCalledWith("projects", { project: "prj_1" });
  const got = button("Got it");
  await act(async () => { got?.click(); got?.click(); });
  expect(onGotIt.mock.calls).toEqual([["m1"]]);
  // Refused: it can be pressed again.
  await act(async () => { done(false); });
  expect(button("Got it")?.disabled).toBe(false);
  await show(card(m, [m, reply("user:u1")]));
  expect(root.textContent).toContain("You have this");
  expect(button("Got it")).toBeUndefined();
});

it("tells the sender who has it, and shows a guest or a channel no button to take it", async () => {
  const mine = msg("user:u1"), theirs = msg("user:u2");
  await show(card(mine, [mine]));
  expect([button("Got it"), root.textContent?.includes("has this")]).toEqual([undefined, false]);
  await show(card(mine, [mine, reply("user:u2")]));
  expect(root.textContent).toContain("Ben has this");
  await show(card(theirs, [theirs]), "guest");
  expect([!!button("Open project"), button("Got it")]).toEqual([true, undefined]);
  await show(card(theirs, [theirs], { conv: { ...conv, kind: "channel", members: ["user:u1", "user:u2", "user:u3"] } }));
  expect(button("Got it")).toBeUndefined();
  await show(card(msg("user:u2", { body: "See mini-item:project/prj_1" }), []));
  expect(button("Open project")).toBeUndefined();
});
