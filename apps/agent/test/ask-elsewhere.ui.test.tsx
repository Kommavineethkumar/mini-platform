// @vitest-environment happy-dom
// "Ask in another project…" on screen: the row and its panel in a message's ⋯ menu, the keyboard, and the Agent in the other place,
// which puts the words in a chat of their own once and leaves what waited there alone.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageMenu } from "../src/ui/MessageMenu";
import { AskedHere } from "../src/ui/AskElsewhere";
import { Controller } from "../src/ui/controller";
import { placesOf } from "../src/ui/places";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const team = (projects: { id: string; name: string }[]) => ({ id: "ws_1", name: "Studio", kind: "org", account: "acct_1", org: { id: "org_1", name: "Acme" }, projects });
const home = { id: "local:home", name: "Personal", kind: "local", projects: [] };
const KITCHEN = { id: "p_1", name: "Kitchen" }, GARDEN = { id: "p_2", name: "Garden" };

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; vi.restoreAllMocks(); });

const settle = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r)); });
const press = (el: HTMLElement | null | undefined) => act(async () => { must(el).click(); await new Promise((r) => setTimeout(r)); });
const key = (k: string) => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const more = () => must(root.querySelector<HTMLButtonElement>(".ag-msg-more button"));
const row = () => document.querySelector<HTMLButtonElement>("[data-ask-elsewhere]");
const rows = () => [...document.querySelectorAll("[data-place]")].map((r) => [...r.querySelectorAll(".t > span")].map((x) => x.textContent));
const say = () => document.querySelector(".ag-send-say")?.textContent;

function ctl(o: { workspaces?: unknown[]; bot?: boolean; attachments?: unknown[]; fails?: boolean; context?: unknown } = {}) {
  const openView = vi.fn();
  const mini = { context: o.context ?? { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1", project: "p_1" }, cap: vi.fn(async () => { if (o.fails) throw new Error("no"); return { workspaces: o.workspaces ?? [home, team([KITCHEN, GARDEN])] }; }), ui: { openView, toastError: vi.fn() }, on: () => () => {} };
  const conv = { id: "c1", title: "Tap", ...(o.bot ? { bot: true } : {}), items: [{ kind: "user", id: "m1", text: "Which tap?", at: 1, ...(o.attachments ? { attachments: o.attachments } : {}) }, { kind: "run", id: "i1", runId: "r1", at: 1 }] };
  return { c: { state: { conv, runs: { r1: { id: "r1", origin: "ui", context: {}, steps: [] } }, actions: [] }, set: vi.fn(), mini } as unknown as Controller, mini, openView };
}
const show = async (c: Controller, what: "message" | "answer" = "message") => {
  await act(() => render(<div data-item="m1"><MessageMenu c={c} itemId={what === "message" ? "m1" : "i1"} text="Which tap?" what={what} /></div>, root));
  await press(more());
  await settle();
};

describe("the row", () => {
  it("is in a message's menu, which stays within ten rows, and not in an answer's", async () => {
    const { c } = ctl();
    await show(c);
    expect(row()?.querySelector(".l")?.textContent).toBe("Ask in another project…");
    expect(document.querySelectorAll('[role="menu"] [role="menuitem"]').length).toBeLessThanOrEqual(10);
    await act(() => render(null, root));
    await show(c, "answer");
    expect(row()).toBeNull();
  });
  it("speaks of a workspace when there is no other project", async () => {
    await show(ctl({ workspaces: [home, team([KITCHEN])] }).c);
    expect(row()?.querySelector(".l")?.textContent).toBe("Ask in another workspace…");
  });
  it.each([["there is only one place", { workspaces: [home], context: { workspace: "local:home" } }], ["it is a bot's chat", { bot: true }], ["the host cannot list them", { fails: true }]])("is not there when %s", async (_w, o) => {
    await show(ctl(o).c);
    expect(row()).toBeNull();
  });
});

describe("the panel", () => {
  it("lists the places, and a press opens the Agent there with the words and nothing sent", async () => {
    const { c, openView } = ctl({ attachments: [{ kind: "text", label: "A note" }] });
    await show(c);
    await press(row());
    expect(document.querySelector(".ag-send h3")?.textContent).toBe("Ask in");
    expect(rows()).toEqual([["Garden", "Studio · Acme"], ["Studio", "Workspace · Acme"], ["Personal", "Workspace"]]);
    expect(say()).toBe("Attached items stay here.");
    expect(document.querySelector('.ag-send input')).toBeNull();
    await press(document.querySelector<HTMLElement>("[data-place]"));
    expect(openView).toHaveBeenCalledExactlyOnceWith({ view: "main", slot: "pane", context: { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1", project: "p_2" }, params: { source: "elsewhere", crossing: expect.stringMatching(/^cx_[a-z0-9]{16}$/), prefill: "Which tap?", data: { project: "p_2" } } });
    expect(document.querySelector(".ag-send")).toBeNull();
  });
  it("is worked with the arrows, and Escape goes back to its row and then closes", async () => {
    await show(ctl().c);
    await press(row());
    expect(document.activeElement?.textContent).toContain("Garden");
    await key("ArrowDown");
    expect(document.activeElement?.textContent).toContain("Workspace · Acme");
    await key("ArrowUp"); await key("ArrowUp");
    expect(document.activeElement?.textContent).toContain("Personal");
    await key("Escape");
    expect(document.activeElement).toBe(row());
    await key("Escape");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(more());
  });
  it("has a field to find a place when there are many", async () => {
    await show(ctl({ workspaces: [home, team([KITCHEN, ...Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, name: `House ${i}` }))])] }).c);
    await press(row());
    const field = must(document.querySelector<HTMLInputElement>(".ag-send input"));
    expect(document.activeElement).toBe(field);
    expect(rows()).toHaveLength(10);
    const type = (v: string) => act(async () => { field.value = v; field.dispatchEvent(new InputEvent("input", { bubbles: true })); });
    await type("house 6");
    expect(rows()).toEqual([["House 6", "Studio · Acme"]]);
    await key("Enter");
    expect(document.activeElement?.textContent).toContain("House 6");
    await type("nowhere");
    expect(say()).toBe("Nothing has that name.");
  });
});

// ---------------------------------------------------------------- the Agent there

type Slot = { present: boolean; value?: unknown };
function agentThere(context: Record<string, string>, { workspaces = [home, team([KITCHEN, GARDEN])] as unknown[], full = false } = {}) {
  const kv = new Map<string, unknown>(), commands: ((cmd: { name: string; args?: unknown }) => void)[] = [];
  const mini = {
    context, settings: {},
    on: (type: string, cb: (cmd: { name: string; args?: unknown }) => void) => { if (type === "command") commands.push(cb); return () => {}; },
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, capStream: async function* () {},
    cap: async (_id: string, op: string, a: { key: string; expected: Slot; replacement: Slot }) => {
      if (op === "contexts") return { workspaces };
      if (op !== "compareExchange") return {};
      if (full) throw new Error("storage is full");
      const now: Slot = kv.has(a.key) ? { present: true, value: kv.get(a.key) } : { present: false };
      if (JSON.stringify(now) !== JSON.stringify(a.expected)) return { swapped: false };
      if (a.replacement.present) kv.set(a.key, structuredClone(a.replacement.value)); else kv.delete(a.key);
      return { swapped: true };
    },
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView: vi.fn() }, invoke: vi.fn(async () => ({ status: "ok", output: {} })),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context, theme: "light" } as never);
  c.watchHandoffs();
  const send = async (params: unknown) => { for (const cb of commands) cb({ name: "view.params", args: { params } }); await settle(); };
  return { c, send };
}
const GO = { source: "elsewhere", crossing: "cx_0123456789abcdef", prefill: "Which tap?", attachments: [{ kind: "page", title: "Taps", url: "https://a.example/tap" }], data: { project: "p_2" } };
const inGarden = { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1", project: "p_2" };

describe("the Agent there", () => {
  it("puts the words in a new chat of that project, and sends nothing", async () => {
    const { c, send } = agentThere(inGarden);
    await send(GO);
    const conv = must(c.state.conv);
    expect(conv).toMatchObject({ items: [], project: "Garden", projectId: "p_2", projectWorkspace: "acct_1/ws_1" });
    expect(await c.draftOf(conv.id)).toBe("Which tap?");
    expect(c.state.attachments).toMatchObject([{ kind: "page", label: "Taps", text: "URL: https://a.example/tap" }]);
    expect(c.state.info).toBeUndefined();
    await act(() => render(<AskedHere c={c} conv={conv} />, root));
    expect(root.textContent).toBe("New chat in Garden");
  });
  it("leaves the message waiting in the new chat's box there as it is", async () => {
    const { c, send } = agentThere(inGarden);
    c.newChat();
    c.saveDraft(undefined, "Half a thought");
    await send(GO);
    expect(await c.draftOf(must(c.state.conv).id)).toBe("Which tap?");
    c.newChat();
    expect(await c.draftOf(undefined)).toBe("Half a thought");
  });
  it("fills the box once: the same hand-off again, after a reload, does nothing", async () => {
    const { c, send } = agentThere(inGarden);
    await send(GO);
    const id = must(c.state.conv).id;
    c.saveDraft(id, "");
    await send(GO);
    expect(c.state.conv?.id).toBe(id);
    expect(c.state.convs).toHaveLength(1);
    expect(await c.draftOf(id)).toBe("");
    expect((await c.claimArrival({ prefill: "x", attachments: [], send: false, elsewhere: { id: GO.crossing, project: "" } })).prefill).toBe("");
  });
  it("says so when the project is gone and Mini opened its workspace", async () => {
    const { c, send } = agentThere({ account: "acct_1", org: "org_1", workspace: "acct_1/ws_1" }, { workspaces: [team([KITCHEN])] });
    await send(GO);
    expect(c.state.info).toBe("The project you picked is not there any more, so this chat is in its workspace. Nothing was sent.");
    expect(must(c.state.conv).projectId).toBeUndefined();
    expect(await c.draftOf(must(c.state.conv).id)).toBe("Which tap?");
  });
  it("fills the new chat's box when the chat cannot be saved, after what waited there", async () => {
    const { c, send } = agentThere(inGarden, { full: true });
    await send(GO);
    expect(c.state.conv).toBeUndefined();
    expect(c.state.prefill?.text).toBe("Which tap?");
  });
  it("keeps the last list when the host stops answering", async () => {
    const { c } = ctl();
    expect(await placesOf(c)).toHaveLength(4);
    (c.mini as unknown as { cap: unknown }).cap = async () => { throw new Error("away"); };
    expect(await placesOf(c)).toHaveLength(4);
  });
});
