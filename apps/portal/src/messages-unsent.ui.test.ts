// @vitest-environment happy-dom
// Words written and not sent: they stay with their conversation, also after another start, and the list says so.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "./session";
import { forgetUnsent, unsentBook, unsentWords } from "./unsent";

const world = vi.hoisted(() => ({ kv: new Map<string, unknown>(), sent: [] as Record<string, unknown>[], refuse: false, hold: null as null | Promise<void>, broken: false, refuseAside: false, draftWrites: [] as string[], bea: 0 }));
const msg = (c: string, n: number, body: string) => ({ id: `${c}-m${n}`, conversation: c, seq: n, from: "user:bea", body, mentions: [], hops: 0, at: n });

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async () => ({ head: 0, entries: {} }), shelvedItems: async () => ({ head: 0, entries: {} }),
}));
vi.mock("./host", async (orig) => {
  const conv = (id: string, title: string) => ({ id, org: "org1", kind: "channel", title, scope: { kind: "org", id: "org1" }, members: ["user:amy", "user:bea"], createdBy: "bea", createdAt: 1, head: 2, lastAt: id === "c1" ? 5 : 4,
    mine: [{ address: "user:amy", readSeq: id === "c1" ? 2 - world.bea : 2, unread: id === "c1" ? world.bea : 0 }], unread: id === "c1" ? world.bea : 0 });
  const all = () => [conv("c1", "launch"), conv("c2", "design")];
  const messages: Record<string, unknown> = {
    conversations: async () => all(), get: async (id: string) => ({ ...all().find((c) => c.id === id)!, names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }),
    open: (id: string) => ({
      id, close() {}, subscribe: () => () => {}, markRead: async () => {},
      send: async (m: { body: string; replyTo?: string }) => { await world.hold; if (world.refuse) throw new Error("offline"); world.sent.push({ to: id, ...m }); return { ...msg(id, 3, m.body), from: "user:amy", ...m }; },
      history: async () => [msg(id, 1, "Hello"), msg(id, 2, "Friday or Monday?")],
    }),
    pending: async () => [], mail: { inbox: async () => [] }, at: () => messages,
  };
  const kv = {
    get: async (k: string) => world.kv.get(k),
    getPrefix: async (p: string) => { if (world.broken) throw new Error("no store"); return [...world.kv].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })); },
    set: async (k: string, v: unknown) => {
      if (k.startsWith("unsent/") || k.startsWith("unsent-aside/")) world.draftWrites.push(k);
      if (world.broken || (world.refuseAside && k.startsWith("unsent-aside/"))) throw new Error("no store");
      world.kv.set(k, structuredClone(v));
    },
    delete: async (k: string) => { if (k.startsWith("unsent/") || k.startsWith("unsent-aside/")) world.draftWrites.push(k); world.kv.delete(k); },
  };
  return { ...(await orig<typeof import("./host")>()), appsAt: async () => [],
    mini: { messages, kv, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: () => () => {}, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const root = document.createElement("div");
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(() => { forgetUnsent(); Object.assign(world, { kv: new Map(), sent: [], refuse: false, hold: null, broken: false, refuseAside: false, draftWrites: [], bea: 0 }); document.body.append(root); });
const close = () => act(() => render(null, root));
afterEach(() => { close(); root.remove(); document.body.innerHTML = ""; });
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
async function mount(conversation = "c1") {
  const { SessionProvider } = await import("./session"), { Messages } = await import("./sections/Messages");
  const s = { account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params: { conversation } }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {})), root); });
  await settle();
}
const who = JSON.stringify(["acct", "org1", "user:amy"]);
/** Closes the app with everything kept, and starts it again. */
const restart = async (conversation?: string) => { window.dispatchEvent(new Event("pagehide")); close(); await settle(); forgetUnsent(); await mount(conversation); };
const row = (id: string) => root.querySelector<HTMLButtonElement>(`.msg-row[data-conversation="${id}"]`)!;
const line = (id: string) => row(id).querySelector(".msg-row-line")?.textContent;
const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')!;
const over = () => root.querySelector(".msg-answering");
const press = async (b?: HTMLElement | null) => { if (!b) throw new Error("nothing to press"); await act(async () => b.click()); await settle(); };
const enter = async () => { await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle(); };
const write = async (words: string) => { await act(async () => { box().value = words; box().dispatchEvent(new Event("input", { bubbles: true })); }); };

it("keeps the words of each conversation while another is open, and says so in the list", async () => {
  await mount();
  await write("Friday,\nif the florist can");
  expect(line("c1")).toBe("Bea Lund: Friday or Monday?");
  await press(row("c2"));
  expect(box().value).toBe("");
  expect(line("c1")).toBe("Draft: Friday, if the florist can");
  expect(row("c1").getAttribute("aria-label")).toMatch(/\. Draft: Friday, if the florist can$/);
  await write("Blue");
  await press(row("c1"));
  expect(box().value).toBe("Friday,\nif the florist can");
  expect(line("c1")).toBe("Bea Lund: Friday or Monday?");
  expect(line("c2")).toBe("Draft: Blue");
  await enter();
  await press(row("c2"));
  expect(world.sent).toEqual([{ to: "c1", body: "Friday,\nif the florist can" }]);
  expect(line("c1")).not.toContain("Draft");
  // An emptied box leaves nothing behind.
  await write("");
  await press(row("c1"));
  expect(box().value).toBe("");
  expect(line("c2")).toBe("Bea Lund: Friday or Monday?");
});

it("has them after another start, with the message they answer, and does not take the keyboard", async () => {
  await mount();
  await press(root.querySelector<HTMLElement>('.msg-item[data-id="c1-m2"] [data-add="reply"]'));
  await write("Friday is best");
  await restart("c1");
  expect(box().value).toBe("Friday is best");
  expect(over()?.textContent).toContain("Friday or Monday?");
  expect(document.activeElement).not.toBe(box());
  await enter();
  expect(world.sent).toEqual([{ to: "c1", body: "Friday is best", replyTo: "c1-m2" }]);
  await restart("c1");
  expect(box().value).toBe("");
  expect(over()).toBeNull();
  expect([...world.kv.keys()].filter((k) => k.startsWith("unsent/"))).toEqual([]);
});

it("a message that goes out after its conversation was left is no draft; one that fails is", async () => {
  await mount();
  let go = () => {};
  const wait = () => { world.hold = new Promise((r) => { go = r; }); };
  wait();
  await write("On my way");
  await enter();
  await press(row("c2"));
  await act(async () => go());
  await settle();
  expect(world.sent).toEqual([{ to: "c1", body: "On my way" }]);
  expect(line("c1")).toBe("Bea Lund: Friday or Monday?");
  wait();
  world.refuse = true;
  await write("Blue it is");
  await enter();
  await press(row("c1"));
  await act(async () => go());
  await settle();
  expect(line("c2")).toBe("Draft: Blue it is");
  await press(row("c2"));
  expect(box().value).toBe("Blue it is");
});

it("shows somebody's new message before one's own draft", async () => {
  await mount("c2");
  await press(row("c1"));
  await write("Friday");
  world.bea = 1;
  await restart("c2");
  expect(line("c1")).toBe("Bea Lund: Friday or Monday?");
  await press(row("c1"));
  expect(box().value).toBe("Friday");
});

it("still keeps them between conversations where nothing can be stored", async () => {
  world.broken = true;
  await mount();
  await write("Friday");
  await press(row("c2"));
  await press(row("c1"));
  expect(box().value).toBe("Friday");
});

it("forgets what is old and not what it cannot read, keeps accounts apart, and puts what comes back before newer words", async () => {
  const key = (w: string, id: string) => `unsent/${encodeURIComponent(w)}/${id}`, w = (draft: string, at: number) => ({ draft, subject: "", picked: [], items: [], at });
  world.kv.set(key(who, "a"), w("Now", Date.now())).set(key(who, "b"), w("Long ago", 5)).set(key(who, "c"), "?").set(key("other", "d"), w("Theirs", Date.now()));
  const book = unsentBook(who);
  await book.ready;
  await settle();
  expect([...book.all().keys()]).toEqual(["a"]);
  expect([...world.kv.keys()]).toEqual([key(who, "a"), key(who, "c"), key("other", "d")]);
  book.giveBack("a", w("First", 0));
  expect(book.of("a")?.draft).toBe("First\n\nNow");
  book.sent("a", w("Something else", 0));
  expect(book.of("a")).toBeDefined();
  expect(unsentWords({ draft: " ", subject: "", picked: [], items: [{ kind: "task", id: "t1", label: "Book the hall" }] as never })).toBe("Book the hall");
});

it("copies what it cannot read before new words are written there, and writes nothing without the copy", async () => {
  const at = `unsent/${encodeURIComponent(who)}/`, aside = () => [...world.kv].filter(([k]) => k.startsWith("unsent-aside/")).map(([, v]) => v);
  const later = { draft: { rich: ["Bring the plans"] }, at: Date.now(), picked: [], items: [] };
  // The second one is read, all but the message it answers.
  const partly = { draft: "Yes", subject: "", picked: [], items: [], at: Date.now(), to: { id: "c2-m1", seq: "one" } };
  world.kv.set(`${at}c1`, later).set(`${at}c2`, partly);
  await mount();
  expect(aside()).toEqual([]);
  world.broken = true;
  await write("Friday");
  window.dispatchEvent(new Event("pagehide"));
  await settle();
  expect(world.kv.get(`${at}c1`)).toEqual(later);
  world.broken = false;
  await write("Friday then");
  window.dispatchEvent(new Event("pagehide"));
  await settle();
  expect(aside()).toEqual([later]);
  expect(world.kv.get(`${at}c1`)).toMatchObject({ draft: "Friday then" });
  await press(row("c2"));
  expect(box().value).toBe("Yes");
  await write("Yes, at nine");
  window.dispatchEvent(new Event("pagehide"));
  await settle();
  expect(aside()).toEqual([later, partly]);
});

const draftRows = () => [...world.kv].filter(([k]) => k.startsWith("unsent/") || k.startsWith("unsent-aside/"));
const flushDrafts = async () => { window.dispatchEvent(new Event("pagehide")); await settle(); };

it.each([
  { name: "a newer draft field", fields: { future: { blocks: ["Fictional richer words"] } } },
  { name: "newer reply metadata", fields: { to: { id: "c1-m1", seq: 1, future: { label: "Fictional reply metadata" } } } },
  { name: "newer picked-person metadata", fields: { picked: [{ address: "user:bea", name: "Bea Lund", future: { label: "Fictional picker metadata" } }] } },
])("keeps $name before writing new words, even when only the aside is refused", async ({ fields }) => {
  const key = `unsent/${encodeURIComponent(who)}/c1`, aside = () => [...world.kv].filter(([k]) => k.startsWith(`unsent-aside/${encodeURIComponent(who)}/c1/`));
  const saved = { draft: "Friday", subject: "", picked: [], items: [], at: Date.now(), ...fields };
  world.kv.set(key, saved);
  await mount();
  expect(box().value).toBe("Friday");
  await flushDrafts();
  expect(draftRows()).toEqual([[key, saved]]);
  expect(world.draftWrites).toEqual([]);
  world.refuseAside = true;
  await write("Friday then");
  window.dispatchEvent(new Event("pagehide"));
  await settle();
  expect(world.kv.get(key)).toEqual(saved);
  expect(aside()).toEqual([]);
  expect(world.draftWrites.length).toBeGreaterThan(0);
  expect(world.draftWrites.every(k => k.startsWith(`unsent-aside/${encodeURIComponent(who)}/c1/`))).toBe(true);
  expect(box().value).toBe("Friday then");
  world.refuseAside = false;
  await write("Friday then at nine");
  window.dispatchEvent(new Event("pagehide"));
  await settle();
  expect(aside().map(([, v]) => v)).toEqual([saved]);
  expect(world.kv.get(key)).toMatchObject({ draft: "Friday then at nine" });
  expect(world.sent).toEqual([]);
});

it("does not delete an apparently empty draft with newer fields on open", async () => {
  const key = `unsent/${encodeURIComponent(who)}/c1`, old = `unsent/${encodeURIComponent(who)}/empty-legacy`;
  const saved = { draft: "", subject: "", picked: [], items: [], at: Date.now(), future: { blocks: ["Fictional newer words"] } };
  world.kv.set(key, saved).set(old, { draft: "", picked: [], items: [], at: Date.now() });
  await mount();
  expect(box().value).toBe("");
  await flushDrafts();
  expect(draftRows()).toEqual([[key, saved]]);
  expect(world.draftWrites).toEqual([old]);
  expect(world.sent).toEqual([]);
});

it("keeps treating a whole known reply reference as readable", async () => {
  const key = `unsent/${encodeURIComponent(who)}/c1`;
  const saved = { draft: "Friday", subject: "", picked: [], items: [], at: Date.now(), to: msg("c1", 1, "Hello") };
  world.kv.set(key, saved);
  await mount();
  expect(box().value).toBe("Friday");
  expect(over()?.textContent).toContain("Hello");
  await flushDrafts();
  expect(draftRows()).toEqual([[key, saved]]);
  expect(world.draftWrites).toEqual([]);
  world.refuseAside = true;
  await write("Friday then");
  window.dispatchEvent(new Event("pagehide"));
  await settle();
  expect(draftRows().map(([k]) => k)).toEqual([key]);
  expect(world.kv.get(key)).toMatchObject({ draft: "Friday then" });
  await press(root.querySelector<HTMLElement>('.msg-item[data-id="c1-m2"] [data-add="reply"]'));
  await flushDrafts();
  expect(world.kv.get(key)).toMatchObject({ draft: "Friday then", to: { id: "c1-m2", seq: 2 } });
  await press(over()?.querySelector<HTMLElement>('[aria-label="Write a new message instead"]'));
  await flushDrafts();
  expect(world.kv.get(key)).toMatchObject({ draft: "Friday then" });
  expect(world.kv.get(key)).not.toHaveProperty("to");
  expect(draftRows().map(([k]) => k)).toEqual([key]);
  expect(world.sent).toEqual([]);
});
