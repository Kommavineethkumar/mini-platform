// @vitest-environment happy-dom
// A record of an app the team made, as a card in a note's Preview and from the "/" menu (teamrecords/), with Mini played by a few lines.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const APP = "dev.mini.sales", KEY = "record:leads:r1", LINK = `mini://open?app=${APP}&item=${encodeURIComponent(KEY)}&ws=ws_1`;
const api = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, shared: undefined as unknown }));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "acc_1/ws_1", account: "acc_1", org: "org_1" }, get settings() { return sdk.settings; }, view: { params: { noteId: "n_a" }, slot: "pane" }, get shared() { return sdk.shared; },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, actions: { did: vi.fn(() => true) },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (ms = 0) => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); if (ms) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const card = () => host.querySelector<HTMLElement>(".record-card"), said = () => card()?.querySelector(".record-said")?.textContent;
const button = (name: RegExp, within: ParentNode = document) => { const b = [...within.querySelectorAll<HTMLButtonElement>("button")].find((x) => name.test(x.getAttribute("aria-label") ?? x.textContent ?? "")); if (!b) throw new Error(`no ${name}`); return b; };
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await tick(); };
const note = (text: string) => ({ id: "n_a", text, title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 });
const mount = async (text: string, preview = true) => {
  api.list.mockResolvedValue([note(text)]);
  await act(async () => { render(<App />, host); });
  await tick(20);
  if (preview) await press(button(/^Preview$/, host));
  await tick();
};

const CHOICES = ["New", "Talking", "Won"].map((v) => ({ label: v, value: v, done: v === "Won" }));
let limited: boolean, is: string, value: string | null, may: boolean, tell: (c: object) => void, set: ReturnType<typeof vi.fn>, look: ReturnType<typeof vi.fn>, openItem: ReturnType<typeof vi.fn>;
const lead = () => ({ ...(limited ? { limited: true } : {}), app: APP, key: KEY, appName: "Sales", title: "Acme", kind: "Lead", dates: [], status: { field: "stage", value, label: value ?? "", done: value === "Won", choices: may ? CHOICES : [] } });
beforeEach(() => {
  vi.clearAllMocks(); sdk.settings = {}; limited = false; is = "here"; value = "New"; may = true; tell = () => {};
  set = vi.fn(async (o: { fields: { stage: string | null }; expect: { stage: string | null } }) => { if (o.expect.stage !== value) return { ok: false, why: "Somebody has changed this lead since.", moved: true }; const was = { stage: value }; value = o.fields.stage; return { ok: true, was }; });
  look = vi.fn(async (items: object[]) => items.map((i) => ({ ...i, is, ...(is === "here" ? { record: lead() } : {}) })));
  openItem = vi.fn(() => true);
  sdk.shared = { look, set, openItem, show: () => {}, onOpen: () => () => {}, did: () => {}, find: async ({ query }: { query: string }) => ({ records: "acme".includes(query) ? [lead()] : [], missed: false }), onRecords: (cb: typeof tell) => { tell = cb; return () => {}; } };
  api.update.mockImplementation(async (_: string, p: { text?: string }) => ({ ...note(p.text ?? ""), updatedAt: 9_000 }));
});
afterEach(() => { render(null, host); });

describe("a record in a note's Preview", () => {
  it("shows how it is now, right after other words too, and opens in its app", async () => {
    await mount(`Plan\nWho we talk to:\n[Acme](${LINK})\nand more`);
    expect(card()?.getAttribute("aria-label")).toBe("Lead: Acme");
    expect(card()?.querySelector(".record-under")?.textContent).toBe("Lead · Sales");
    await press(button(/^Open Acme in Sales$/));
    expect(openItem).toHaveBeenCalledWith({ app: APP, key: KEY });
    expect(look).toHaveBeenCalledTimes(1);
    expect(api.update).not.toHaveBeenCalled();
  });
  it("has its status changed there, with Undo, and the note's words stay as they were", async () => {
    await mount(`Plan\n\n${LINK}`);
    await press(button(/^New: change the status of Acme$/));
    expect([...document.querySelectorAll('[role^="menuitem"]')].map((x) => x.textContent)).toEqual(["New", "Talking", "Won"]);
    await press([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')][2] as HTMLElement);
    expect(set.mock.calls).toEqual([[{ app: APP, key: KEY, fields: { stage: "Won" }, expect: { stage: "New" } }]]);
    expect(said()).toBe("Now Won");
    await press(button(/^Undo: Now Won$/));
    expect([value, said()]).toEqual(["New", "Back to New"]);
    expect(api.update).not.toHaveBeenCalled();
  });
  it("goes back to none, where it had none", async () => {
    value = null;
    await mount(`Plan\n\n${LINK}`);
    await press(button(/^Set status: change/));
    await press([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')][0] as HTMLElement);
    await press(button(/^Undo: Now New$/));
    expect([value, said()]).toEqual([null, "Back to no status"]);
  });
  it("shows a teammate's change soon after, and keeps what they set in between", async () => {
    await mount(`Plan\n\n${LINK}`);
    value = "Talking";
    await press(button(/^New: change/));
    await press([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')][2] as HTMLElement);
    expect(said()).toBe("It was not changed. Somebody has changed this lead since.");
    expect(button(/^Talking: change/)).toBeTruthy();
    value = "Won";
    tell({ app: APP, keys: [KEY] });
    await tick(400);
    expect(button(/^Won: change/)).toBeTruthy();
  });
  it("is only looked at by someone who may only look; gone, closed, off and out of reach are said, with the name from the link", async () => {
    may = false;
    await mount(`Plan\n\n[Acme deal](${LINK})`);
    expect(card()?.textContent).toMatch(/Acme.*New$/);
    expect([...(card()?.querySelectorAll("button") ?? [])]).toHaveLength(1);
    const under = async (now: string) => { is = now; tell({}); await tick(400); return [card()?.querySelector(".record-name")?.textContent, card()?.querySelector(".record-under")?.textContent]; };
    expect(await under("away")).toEqual(["Acme", "Was New. Can't be read now"]);
    expect(await under("closed")).toEqual(["Acme deal", "Not shared with you now"]);
    expect(await under("gone")).toEqual(["Acme deal", "No longer in Sales"]);
    expect(await under("noApp")).toEqual(["Acme deal", "Sales is off or not installed"]);
    expect(card()?.querySelectorAll("button")).toHaveLength(0);
  });
  it("stays an ordinary link in a Mini that can't read it, and for another workspace", async () => {
    await mount(`Plan\n\n[Acme](${LINK.replace("ws_1", "ws_2")})`);
    expect(card()).toBeNull();
    expect(button(/^Acme$/, host).className).toBe("md-wiki");
    render(null, host);
    sdk.shared = { ...(sdk.shared as object), look: undefined };
    await mount(`Plan\n\n[Acme](${LINK})`);
    expect(card()).toBeNull();
    expect(look).not.toHaveBeenCalled();
  });
});

describe("a record named in a sentence", () => {
  const chip = () => host.querySelector<HTMLElement>(".record-mention");
  it("has the name it has now, and opens in its app", async () => {
    await mount(`Plan\n\nWe met [Acme before](${LINK}) today.`);
    expect([card(), chip()?.tagName, chip()?.textContent, chip()?.title]).toEqual([null, "BUTTON", "Acme", "Sales · New"]);
    expect(chip()?.closest("p")?.textContent).toBe("We met Acme today.");
    await press(button(/^Open Acme in Sales$/));
    expect(openItem).toHaveBeenCalledWith({ app: APP, key: KEY });
    expect(api.update).not.toHaveBeenCalled();
  });
  it("shows whoever may not see it, or can't now, the words as they were written", async () => {
    is = "closed";
    await mount(`Plan\n\nWe met [A record in Sales](${LINK}) today.`);
    expect([chip()?.textContent, chip()?.title]).toEqual(["A record in Sales", "Not shared with you now"]);
    is = "gone"; tell({}); await tick(400);
    expect([chip()?.textContent, chip()?.classList.contains("gone")]).toEqual(["A record in Sales", true]);
    is = "noApp"; tell({}); await tick(400);
    expect([chip()?.tagName, chip()?.title]).toEqual(["SPAN", "Sales is off or not installed"]);
  });
  it("is an ordinary link for another workspace", async () => {
    await mount(`Plan\n\nWe met [Acme](${LINK.replace("ws_1", "ws_2")}) today.`);
    expect([chip(), button(/^Acme$/, host).className]).toEqual([null, "md-wiki"]);
  });
});

describe("Record from a team app, in the menu", () => {
  const type = async (chars: string) => {
    const ta = host.querySelector<HTMLTextAreaElement>("textarea.body") as HTMLTextAreaElement;
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    for (const c of chars) await act(async () => { ta.value += c; ta.setSelectionRange(ta.value.length, ta.value.length); ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: c })); });
    await tick();
    return ta;
  };
  const rows = () => [...document.querySelectorAll<HTMLElement>('.insert-menu [role="option"]')];
  it("puts the chosen one in as a link on a line of its own", async () => {
    sdk.settings = { labsQuickInsert: true };
    await mount("Plan\n", false);
    const ta = await type("/record from");
    expect(rows().map((r) => r.querySelector(".t")?.textContent)).toEqual(["Record from a team app"]);
    await press(rows()[0] as HTMLElement);
    await tick(20);
    const field = document.querySelector<HTMLInputElement>(".record-search") as HTMLInputElement;
    expect(document.querySelector(".record-row")?.textContent).toBe("AcmeLead in Sales · New");
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await tick();
    expect(ta.value).toBe(`Plan\n\n[Acme](${LINK})\n`);
    expect(document.querySelector(".record-picker")).toBeNull();
  });
  it("is offered after [[ too, under the notes and with no switch, and is named right there in the sentence", async () => {
    await mount("Plan\nCall", false);
    const ta = await type(" [[ac");
    await tick(200);
    expect(rows().map((r) => r.textContent)).toEqual(["AcmeSales"]);
    expect(document.querySelector('.insert-menu [role="listbox"]')?.getAttribute("aria-label")).toBe("Notes and records to link to");
    await press(rows()[0] as HTMLElement);
    expect(ta.value).toBe(`Plan\nCall [Acme](${LINK})`);
    expect([ta.selectionStart, rows()]).toEqual([ta.value.length, []]);
  });
  it("stays offered while a new note is kept for the first time", async () => {
    api.create.mockImplementation(async (text: string) => ({ id: "n_b", note: { ...note(text), id: "n_b" } }));
    await mount("Plan\n", false);
    await press(button(/^New note/, host));
    await type("Round [[ac");
    await tick(1500);
    expect(api.create).toHaveBeenCalled();
    expect(rows().map((r) => r.textContent)).toEqual(["AcmeSales"]);
  });
  it("is named by its app alone where not everyone may see it", async () => {
    limited = true;
    await mount("Plan\nCall", false);
    const ta = await type(" [[ac");
    await tick(200);
    await press(rows()[0] as HTMLElement);
    expect(ta.value).toBe(`Plan\nCall [A record in Sales](${LINK})`);
  });
  it("is not offered to show a note's text, nor after [[ where Mini can't list them", async () => {
    await mount("Plan\n", false);
    await type("![[ac");
    await tick(200);
    expect(rows()).toEqual([]);
    render(null, host);
    sdk.shared = undefined;
    await mount("Plan\n", false);
    await type("[[ac");
    await tick(200);
    expect(rows()).toEqual([]);
  });
  it("is not offered where Mini can't list them", async () => {
    sdk.settings = { labsQuickInsert: true }; sdk.shared = undefined;
    await mount("Plan\n", false);
    await type("/record from");
    expect(rows()).toEqual([]);
  });
});
