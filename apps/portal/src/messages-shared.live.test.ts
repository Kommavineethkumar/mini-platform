// @vitest-environment happy-dom
// A task put in a message, end to end against a real Portal on this machine with three accounts: the sender, a teammate and
// someone in the conversation who has no access to the board. Started by `a_task_in_a_message_on_a_disposable_portal` in
// crates/mini-portal/tests/integration/tasks.rs; skipped without it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Kv } from "@mini/sdk";
import type { Session } from "./session";

interface Who { id: string; token: string }
const raw = process.env.MINI_ITEM_PORTAL_FIXTURE;
const w = vi.hoisted(() => ({ messages: null as unknown, request: null as unknown }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: {
  get messages() { return w.messages; }, portal: { request: (...a: unknown[]) => (w.request as (...x: unknown[]) => unknown)(...a) },
  context: { account: "fixture" }, on: () => () => {}, settings: {}, ui: { openView: () => {} },
} }));

it.skipIf(!raw)("shows each reader what they may see, and where it stands now", async () => {
  const f = JSON.parse(raw ?? "") as { base: string; org: string; workspace: string; task: string; author: Who; peer: Who; outsider: Who };
  const base = new URL(f.base);
  expect(base.origin).toBe(`http://127.0.0.1:${base.port}`);
  const { makeMessages, MiniApiError } = await import("@mini/sdk");
  const answered: string[] = [];
  const portal = async <T,>(token: string, method: string, route: string, body?: unknown): Promise<T> => {
    const res = await fetch(f.base + route, { method, redirect: "error", signal: AbortSignal.timeout(4000), headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await res.text(), data = JSON.parse(text);
    answered.push(text);
    if (!res.ok) throw new MiniApiError(data.error?.code, data.error?.message, res.status);
    return data;
  };
  const root = document.createElement("div");
  document.body.append(root);
  const as = async (me: Who, shell: boolean, open?: string) => {
    await act(() => render(null, root));
    const store = new Map<string, unknown>();
    const kv: Kv = { async get<T>(k: string) { return store.get(k) as T | undefined; }, async set(k, v) { store.set(k, v); }, async delete(k) { store.delete(k); }, async list() { return [...store.keys()]; } };
    w.request = (_a: string, method: string, path: string, body?: unknown) => portal(me.token, method, path, body);
    w.messages = makeMessages({ kv, target: () => ({ account: me.id, org: f.org }), async request<T>(method: string, path: string, body?: unknown): Promise<T> {
      const u = new URL(path, base.origin);
      u.searchParams.delete("account"); u.searchParams.delete("org");
      return portal<T>(me.token, method, `/orgs/${f.org}${u.pathname.slice("/api/v1/messages".length)}${u.search}`, body);
    } });
    answered.length = 0;
    const [{ SessionProvider }, { Messages }, { setAccount }] = await Promise.all([import("./session"), import("./sections/Messages"), import("./portal")]);
    setAccount(me.id);
    const session = { account: me.id, role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: f.org, name: "Acme", role: "member", workspaces: shell ? [{ id: f.workspace, name: "Engineering", role: "member", projects: [] }] : [] },
      me: { user: { id: me.id, name: "Me", email: "me@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params: open ? { conversation: open } : {} }, go: () => {} } as unknown as Session;
    await act(async () => { render(h(SessionProvider, { session }, h(Messages, {})), root); });
  };
  const button = (name: RegExp) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => name.test((x.getAttribute("aria-label") || x.textContent || "").trim())); if (!b) throw new Error(`no ${name}`); return b; };
  const cards = () => [...root.querySelectorAll(".msg-card")].map((c) => c.textContent ?? "");

  const made = await portal<{ conversation: { id: string } }>(f.author.token, "POST", `/orgs/${f.org}/conversations`, { kind: "channel", title: "opening", members: [`user:${f.peer.id}`, `user:${f.outsider.id}`], scope: { kind: "org", id: f.org } });
  const c = made.conversation.id;

  // the sender picks it by name and sends it with no words
  await as(f.author, true, c);
  await vi.waitFor(() => button(/^Add a task or project$/));
  await act(async () => { button(/^Add a task or project$/).click(); });
  await vi.waitFor(() => expect(document.querySelector("button[data-item]")).not.toBeNull());
  await act(async () => { document.querySelector<HTMLButtonElement>("button[data-item]")?.click(); });
  await act(async () => { button(/^Send$/).click(); });
  await vi.waitFor(() => expect(cards()).toEqual([expect.stringMatching(/Hang the lights.*To do/)]));
  const stored = await portal<{ messages: { body: string }[] }>(f.peer.token, "GET", `/orgs/${f.org}/conversations/${c}/messages`);
  expect(stored.messages.map((m) => m.body)).toEqual([`mini://open?app=dev.mini.teamboard&item=task%3A${f.task}&ws=${f.workspace}`]);

  // a teammate reads it, and it follows the board while they look
  await as(f.peer, true, c);
  await vi.waitFor(() => expect(cards()).toEqual([expect.stringMatching(/Hang the lights.*To do/)]));
  await portal(f.author.token, "POST", `/tasks/${f.task}/move`, { column: "done" });
  (await import("./portal")).setAccount(f.peer.id);
  await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: {} })); });
  await vi.waitFor(() => expect(cards()).toEqual([expect.stringMatching(/Hang the lights.*Done/)]));

  // someone without the board learns that something is there, and nothing in what their Mini was sent names it
  await as(f.outsider, false, c);
  await vi.waitFor(() => expect(cards()).toEqual([expect.stringContaining("You can’t open this task")]));
  expect(answered.join("\n")).not.toContain("Hang the lights");
  act(() => render(null, root));
}, 60_000);
