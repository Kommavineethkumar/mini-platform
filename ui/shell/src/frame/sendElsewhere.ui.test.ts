// @vitest-environment happy-dom
// "Another project…" in the "Send to…" window: when it is there, each step and each way out, what opens in the other place, and what the
// sending app is told.
import { Fragment, h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, ContextsTree } from "@mini/types";
import type { FrameCtx } from "./bridge";
import { must } from "../testSupport";

const m = vi.hoisted(() => ({ happened: [] as unknown[], asked: [] as string[], apps: (async () => []) as () => Promise<unknown>, delivered: [] as unknown[] }));
vi.mock("../api/client", async (orig) => {
  const c = await orig<typeof import("../api/client")>();
  return { ...c, req: (_m: string, path: string) => { m.asked.push(path); return m.apps(); }, api: { ...c.api, coreSettings: vi.fn(async () => ({})), saveCoreSettings: vi.fn(async () => ({})) } };
});
vi.mock("../state/store", async (orig) => ({ ...(await orig<object>()), openView: (r: unknown) => { m.happened.push(r); return null; } }));
const { IntentChooser, intentAsk, onIntentSend, sendIntent, sendOwn } = await import("./IntentChooser");
const { TakeDialog } = await import("./TakeDialog");
const { takeCard } = await import("../state/takeStore");
const { contexts, toasts } = await import("../state/store");
const { labSendPlace, labWentTo } = await import("../state/labSignals");
const { presenting } = await import("../state/audience");

const CREATIVE = "dev.mini.creative";
const takes = (intent: string) => ["agent", "notes"].map((id) => ({ id: `${id}/view:main`, appId: id, appName: id === "notes" ? "Notes" : "Agent", title: "Take it", intent, kind: "view", view: "main", icon: "/i.svg" }));
const there = (id: string, name: string, more: object = {}, how: object = { view: "main" }) => ({ id, enabled: true, manifest: { id, name, entry: { ui: "ui/" }, views: [{ id: "main", title: name }], intents: ["share.text", "share.url", "create.event"].map((intent) => ({ intent, title: `Into ${name}`, ...how })) }, ...more });
const tree = (role = "member"): ContextsTree => ({
  local: [{ id: "local:home", name: "Home" }],
  accounts: [{ id: "acc", portalUrl: "", user: { id: "u", email: "", name: "Me" }, orgs: [
    { id: "acme", name: "Acme", role: "member", workspaces: [{ id: "acc/w", name: "Design", role, projects: [{ id: "p1", name: "Website refresh", role }, { id: "p2", name: "Read only", role: "viewer" }] }] },
    { id: "beta", name: "Beta", role: "member", workspaces: [{ id: "acc/b", name: "Far", role: "member", projects: [] }] },
  ] }],
  active: { workspace: "local:home" },
});
const HOME: Context = { workspace: "local:home" }, SPACE: Context = { account: "acc", org: "acme", workspace: "acc/w" };
const root = document.createElement("div"), pane = document.createElement("button");
const frame = (context?: Context) => ({ appId: CREATIVE, itemId: "i1", context, win: { postMessage: (r: Record<string, unknown>) => { m.happened.push(r); } } }) as unknown as FrameCtx;
const DATA = { title: "Launch", text: "Sunrise", back: { view: "main", params: { session: "s1" } }, sessionId: "s1" };

beforeEach(() => {
  Object.assign(m, { happened: [], asked: [], delivered: [], apps: async () => [there("board", "Board"), there(CREATIVE, "Creative"), there("acts", "Acts", {}, { action: "acts.do.v1" }), there("off", "Off", { enabled: false })] });
  localStorage.clear(); toasts.value = [];
  contexts.value = tree(); labSendPlace.value = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "GET") return { ok: true, json: async () => ({ handlers: takes(new URL(url, "http://x").searchParams.get("intent") ?? "") }) };
    m.delivered.push(JSON.parse(String(init.body)));
    return { ok: true, json: async () => ({ ok: true, status: "opened" }) };
  }));
  document.body.append(pane, root);
  pane.focus();
  act(() => render(h(Fragment, null, h(IntentChooser, {}), h(TakeDialog, {})), root));
});
afterEach(async () => {
  await act(async () => { takeCard.peek()?.choose(null); presenting.value = false; });
  act(() => render(null, root)); root.remove(); pane.remove(); intentAsk.value = null; contexts.value = null; labSendPlace.value = false; labWentTo.value = false; vi.unstubAllGlobals();
});

const settled = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const buttons = () => [...root.querySelectorAll("button")].map((b) => b.textContent);
const press = async (label: string) => { await act(async () => { must([...root.querySelectorAll("button")].find((b) => b.textContent === label)).click(); }); await settled(); };
const row = async (name: string) => { await act(async () => { must([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((r) => r.querySelector(".ic-app")?.textContent === name)).click(); }); await settled(); };
const names = () => [...root.querySelectorAll(".ic-app")].map((e) => e.textContent);
const title = () => root.querySelector('[role="dialog"] .dh')?.textContent ?? null;
const key = async (k: string) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settled(); };
async function send(context: Context | undefined = SPACE, intent = "share.text", data: Record<string, unknown> = DATA, more: object = {}) {
  await act(async () => { void onIntentSend(frame(context), { id: "r1", intent, choose: true, data, ...more }); }); await settled();
}
const told = () => m.happened.filter((x) => (x as { type?: string }).type === "intent.result");
const cancelled = { ok: false, handler: null, status: "cancelled" };
const ANOTHER = "Another project…";

describe("the button", () => {
  it("is in the window of a text, a link and an event, and not of another send", async () => {
    for (const [intent, data, shown] of [["share.text", DATA, true], ["share.url", { url: "https://a.example/" }, true], ["create.event", { title: "Review" }, true], ["create.task", { title: "T" }, false], ["share.url", { url: "mini://open?app=x" }, false]] as const) {
      await send(SPACE, intent, data);
      expect([intent, buttons().includes(ANOTHER)]).toEqual([intent, shown]);
      await key("Escape");
    }
  });
  it("is not there with the lab off, with no other place, from no pane, while presenting, or for a send with no pane of its own", async () => {
    const absent = async () => { expect(title()).toContain("Send to…"); expect(buttons()).not.toContain(ANOTHER); await key("Escape"); };
    labSendPlace.value = false; await send(); await absent(); labSendPlace.value = true;
    contexts.value = { ...tree(), accounts: [] }; await send(HOME); await absent(); contexts.value = tree();
    contexts.value = tree("viewer"); await send(); await absent(); contexts.value = tree();
    await send(null as never); await absent();
    presenting.value = true; await send(); await absent(); presenting.value = false;
    await act(async () => { void sendIntent(CREATIVE, "share.text", DATA, true); }); await settled(); await absent();
    await act(async () => { void sendOwn("your clipboard", "share.text", DATA); }); await settled(); await absent();
  });
  it("goes as soon as someone else may be looking", async () => {
    await send();
    expect(buttons()).toContain(ANOTHER);
    await act(async () => { presenting.value = true; });
    expect(buttons()).not.toContain(ANOTHER);
  });
});

describe("the way there", () => {
  it("offers the places of the same organisation the person can add to, and says what stays", async () => {
    await send(); await press(ANOTHER);
    expect(title()).toBe("Send to another projectFrom Creative");
    expect(names()).toEqual(["Website refresh"]);
    expect(root.querySelector(".tk-stays")?.textContent).toBe("What is in Acme stays in Acme.");
    expect([...root.querySelectorAll(".ic-line-text")].map((l) => l.textContent)).toEqual(["Launch", "Sunrise"]);
    await key("Escape"); await key("Escape");
    await send(HOME); await press(ANOTHER);
    expect(names().sort()).toEqual(["Design", "Far", "Website refresh"]);
    expect(root.querySelector(".tk-stays")).toBeNull();
  });
  it("opens the app there with the words alone, after the sending app was told what it always is", async () => {
    labWentTo.value = true;
    await send(); await press(ANOTHER); await row("Website refresh");
    expect(title()).toBe("Send to… in Website refreshFrom Creative");
    expect(names()).toEqual(["Board"]);
    expect(buttons().some((b) => b === ANOTHER || b === "Pick several")).toBe(false);
    expect(root.querySelector(".ic-always")).toBeNull();
    expect(m.happened).toEqual([]);
    await row("Board");
    expect(m.asked).toEqual(["/api/v1/apps?workspace=acc%2Fw&account=acc&org=acme&project=p1"]);
    expect(m.happened).toEqual([
      expect.objectContaining({ type: "intent.result", re: "r1", ok: true, handler: "board/view:main", status: "opened" }),
      { appId: "board", viewId: "main", params: { intent: "share.text", data: { title: "Launch", text: "Sunrise" }, from: CREATIVE }, context: { ...SPACE, project: "p1" } },
    ]);
    expect(Object.keys(must(told()[0]) as object).sort()).toEqual(["handler", "mini", "ok", "re", "status", "type"]);
    // Nothing by the host, and only the place is noted.
    expect(m.delivered).toEqual([]);
    expect(Object.keys(localStorage)).toEqual(["mini.take.last.v1"]);
    expect(intentAsk.value).toBeNull();
  });
  it("gives an event with no Always use this", async () => {
    await send(SPACE, "create.event", { title: "Review", start: 5, url: "https://a.example/" }); await press(ANOTHER); await row("Website refresh");
    expect(root.querySelector(".ic-always")).toBeNull();
    await row("Board");
    expect(m.happened.at(-1)).toMatchObject({ params: { intent: "create.event", data: { title: "Review", start: 5 } } });
  });
  it("still sends here after going back", async () => {
    await send(); await press(ANOTHER); await press("Back");
    expect(names()).toEqual(["Agent", "Notes"]);
    expect(document.activeElement?.getAttribute("role")).toBe("combobox");
    await row("Notes");
    expect(m.delivered).toMatchObject([{ handler: "notes/view:main", data: DATA }]);
  });
  it("comes back when no app there takes it, or the host does not say, with one notice", async () => {
    for (const [apps, words] of [[async () => [there(CREATIVE, "Creative")], "No app in Website refresh takes text yet."], [async () => { throw new Error("offline"); }, "Mini could not look in Website refresh. Try again."]] as const) {
      m.apps = apps; toasts.value = [];
      await send(); await press(ANOTHER); await row("Website refresh");
      expect(toasts.value.map((t) => t.text)).toEqual([words]);
      expect(names()).toEqual(["Agent", "Notes"]);
      await key("Escape");
    }
    expect(localStorage.length).toBe(0);
  });
});

describe("the ways out", () => {
  it("each answers cancelled once and gives the keyboard back to the pane", async () => {
    await send(); await press(ANOTHER); await key("Escape");
    expect(title()).toContain("Send to…From Creative");
    await key("Escape");
    expect([title(), document.activeElement === pane, told().length]).toEqual([null, true, 1]);
    await send(); await press(ANOTHER); await row("Website refresh"); await key("Escape");
    expect([title(), document.activeElement === pane, told().length]).toEqual([null, true, 2]);
    for (const t of told()) expect(t).toMatchObject(cancelled);
    expect(m.happened).toHaveLength(2);
  });
  it("closes at each step when someone else may be looking, and opens nothing", async () => {
    await send(); await press(ANOTHER);
    await act(async () => { presenting.value = true; }); await settled();
    expect([title(), told()[0]]).toEqual([null, expect.objectContaining(cancelled)]);
    presenting.value = false;
    await send(); await press(ANOTHER); await row("Website refresh");
    await act(async () => { presenting.value = true; }); await settled();
    expect([title(), told()[1], m.happened.length]).toEqual([null, expect.objectContaining(cancelled), 2]);
  });
  it("keeps its turn: another app's send waits until this one is over", async () => {
    await send(); await press(ANOTHER);
    await act(async () => { void sendIntent("dev.mini.editor", "share.text", { text: "Other" }, true); }); await settled();
    expect(root.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    await row("Website refresh"); await row("Board");
    expect(root.querySelector(".ic-sent")?.textContent).toContain("Other");
  });
});
