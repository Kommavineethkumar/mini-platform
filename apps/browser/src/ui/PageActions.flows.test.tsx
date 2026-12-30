// Flows BRW-21 (Summarize / Translate / Explain on a selection's right-click menu) and BRW-23 (Page actions › Change This Site's Layout).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { makeAppSwitch } from "@mini/kit";

const pages = signal<Record<string, unknown>>({ a: { adapter: "system", wvId: "wv1", loadCompletion: 1 } });
const tabs = signal<{ activeId: string; tabs: Record<string, unknown>[] }>({ activeId: "a", tabs: [] });
const posted: unknown[] = [];
const edits = { n: 0 };
const editSite = vi.fn(), revertSite = vi.fn(), send = vi.fn(), quietToast = vi.fn(), evalIn = vi.fn();
vi.mock("../pages", () => ({ pages, evalIn, control: vi.fn(), inspectTab: vi.fn(), reopenTab: vi.fn() }));
vi.mock("../state", () => ({ tabs, settings: { value: {} } }));
vi.mock("../mini", () => ({ mini: { context: { workspace: "w" }, intents: { send } } }));
vi.mock("../live", () => ({ quietToast }));
vi.mock("../tabActions", () => ({ copyText: vi.fn(), openTab: vi.fn(), splitTab: vi.fn() }));
vi.mock("../shell", () => ({ postShell: (m: unknown) => { posted.push(m); } }));
vi.mock("../siteLayoutLive", () => ({ editSite, revertSite, siteEditCount: () => edits.n }));
vi.mock("./common", () => ({ Popup: ({ children }: { children: preact.ComponentChildren }) => h("div", {}, children) }));
const { PageActions } = await import("./PageActions");
const { PageContextMenu } = await import("./PageContextMenu");
const { capturePageActionSource } = await import("../integrations");
await import("../makeAppThis"); // loaded on the press, which a test does not wait for

const tab = (over: Record<string, unknown> = {}) => ({ id: "a", url: "https://harbourline.example/news", title: "Harbour", private: false, agent: false, ...over });
let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  posted.length = 0; edits.n = 0;
  editSite.mockClear(); revertSite.mockClear(); send.mockReset().mockResolvedValue({ ok: true }); quietToast.mockClear();
  evalIn.mockReset().mockResolvedValue("A synthetic page.");
  tabs.value = { activeId: "a", tabs: [tab()] };
});
afterEach(() => { render(null, root); root.remove(); });

const labels = () => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "");
const item = (text: string) => { const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.trim() === text); if (!b) throw new Error(`no item ${text}`); return b; };
const contextMenu = (selectionText?: string) => {
  const menu = { tabId: "a", source: capturePageActionSource("a") as NonNullable<ReturnType<typeof capturePageActionSource>>, x: 120, y: 150, pageX: 120, pageY: 150, hit: selectionText ? { selectionText } : {} };
  const close = vi.fn();
  act(() => render(h(PageContextMenu, { menu, onClose: close }), root));
  // Open the rows that wait behind More…, so every page action is on screen.
  act(() => { item("More…").click(); });
  return close;
};

it("BRW-21: a selection's right-click menu offers Ask, Summarize, Translate and Explain, in that order", () => {
  contextMenu("The ferry taught the town to wait.");
  const l = labels();
  const at = (s: string) => l.indexOf(s);
  expect(at("Ask the agent about the selection")).toBeGreaterThan(-1);
  // Ask is a daily row and the shortcuts wait behind More…, so Ask comes first and the three shortcuts follow together.
  expect(at("Summarise selection")).toBeGreaterThan(at("Ask the agent about the selection"));
  expect([at("Translate selection"), at("Explain selection")]).toEqual([at("Summarise selection") + 1, at("Summarise selection") + 2]);
});

it("BRW-21: Summarize hands the text to the shell's Lasso card, once, with where the menu was", () => {
  const close = contextMenu("The ferry taught the town to wait.");
  act(() => { item("Summarise selection").click(); item("Explain selection").click(); });
  expect(close).toHaveBeenCalledOnce();
  expect(posted).toEqual([{ type: "lasso.run", action: "summarize", text: "The ferry taught the town to wait.", url: "https://harbourline.example/news", title: "Harbour", rect: { x: 120, y: 150, w: 0, h: 0 } }]);
  expect(send).not.toHaveBeenCalled(); // not the Ask path: the card's own shortcut
});

it.each([
  ["Ask the agent about this page", "none", "No Agent app is available for this action."],
  ["Ask the agent about the selection", "denied", "Browser wasn’t allowed to hand this to Agent."],
  ["Ask the agent about this page", "cancelled", undefined],
  ["Ask the agent about the selection", "pending", undefined],
] as const)("reports only a definite refused handoff from %s (%s)", async (label, status, feedback) => {
  let finish!: () => void;
  send.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: false, status, handler: null }); }));
  const close = contextMenu("An exact synthetic selection.");
  const ask = item(label);
  await act(async () => { ask.click(); ask.click(); });
  expect(close).toHaveBeenCalledOnce();
  const text = label.endsWith("selection") ? "An exact synthetic selection." : "A synthetic page.";
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ beside: true, intent: "ask.agent", data: expect.objectContaining({
    attachments: [{ kind: "page", title: "Harbour", url: "https://harbourline.example/news", text }],
  }) }));
  await act(async () => { finish(); });
  if (feedback) expect(quietToast).toHaveBeenCalledExactlyOnceWith(feedback);
  else expect(quietToast).not.toHaveBeenCalled();
});

it.each(["read rejected", "malformed reply"] as const)("does not stage an unread page for Agent (%s)", async failure => {
  if (failure === "read rejected") evalIn.mockRejectedValueOnce(new Error("Fixture page read unavailable"));
  else evalIn.mockResolvedValueOnce({ unexpected: "synthetic reply" });
  const close = contextMenu();
  await act(async () => { item("Ask the agent about this page").click(); });
  expect(close).toHaveBeenCalledOnce();
  expect(evalIn).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledExactlyOnceWith("Browser couldn’t read this page for Agent. Try again after it loads, or ask about a selection.");

  const closeRetry = contextMenu();
  evalIn.mockResolvedValueOnce("Reviewed synthetic page text.");
  await act(async () => { item("Ask the agent about this page").click(); });
  expect(closeRetry).toHaveBeenCalledOnce();
  expect(evalIn).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledExactlyOnceWith({ beside: true, intent: "ask.agent", data: {
    prompt: "Help me understand Harbour",
    attachments: [{ kind: "page", title: "Harbour", url: "https://harbourline.example/news", text: "Reviewed synthetic page text." }],
  } });
});

it("BRW-21: no shortcuts without a selection, nor on a private or agent tab", () => {
  contextMenu();
  expect(labels()).not.toContain("Summarise selection");
  tabs.value = { activeId: "a", tabs: [tab({ private: true })] };
  contextMenu("Secret words");
  expect(labels()).not.toContain("Translate selection");
  tabs.value = { activeId: "a", tabs: [tab({ agent: true })] };
  contextMenu("Agent words");
  expect(labels()).not.toContain("Explain selection");
});

it("BRW-23: Page actions always offers Change This Site's Layout, which starts the shell's edit mode", () => {
  act(() => render(h(PageActions, { tabId: "a", onDone: () => true }), root));
  expect(labels()).toContain("Change this site's layout…");
  expect(labels()).not.toContain("Undo this site's layout changes");
  act(() => { item("Change this site's layout…").click(); });
  expect(editSite).toHaveBeenCalledOnce();
});

it("BRW-23: a context menu cannot start layout editing on a replacement active tab", () => {
  const b = tab({ id: "b", url: "https://another.example/" });
  tabs.value = { activeId: "a", tabs: [tab(), b] };
  const close = contextMenu();
  const edit = item("Change this site's layout…");
  act(() => { tabs.value = { activeId: "b", tabs: [tab(), b] }; edit.click(); });
  expect(close).toHaveBeenCalledOnce();
  expect(editSite).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledOnce();
});

it("BRW-23: with saved edits it shows their count, and the way back to the site's own", () => {
  edits.n = 2;
  act(() => render(h(PageActions, { tabId: "a", onDone: () => true }), root));
  expect(labels()).toContain("Change this site's layout… (2 edits)");
  act(() => { item("Undo this site's layout changes").click(); });
  expect(revertSite).toHaveBeenCalledWith("harbourline.example");
});

it("BRW-23: a page that cannot be edited (private tab, not a web page) offers no layout entry", () => {
  tabs.value = { activeId: "a", tabs: [tab({ private: true })] };
  act(() => render(h(PageActions, { tabId: "a", onDone: () => true }), root));
  expect(labels().some((l) => l.startsWith("Change this site"))).toBe(false);
  tabs.value = { activeId: "a", tabs: [tab({ url: "mini://newtab" })] };
  act(() => render(h(PageActions, { key: "2", tabId: "a", onDone: () => true }), root));
  expect(labels().some((l) => l.startsWith("Change this site"))).toBe(false);
});

it("offers the two copies that keep the source with a selection only, and with Reader open for the words picked there", () => {
  contextMenu("The ferry taught the town to wait.");
  expect(labels()).toEqual(expect.arrayContaining(["Copy with source", "Copy link to this passage"]));
  contextMenu();
  expect(labels()).not.toContain("Copy with source");
  // The Browser's own menu does not know the selection: with Reader open and nothing picked there, no selection row shows.
  const reader = document.createElement("div");
  reader.innerHTML = '<div class="reader"><p data-b="0">Words in Reader.</p></div>';
  document.body.append(reader);
  try {
    act(() => { render(null, root); render(h(PageActions, { tabId: "a", onDone: vi.fn() }), root); });
    expect(labels()).toContain("Save page to Notes");
    expect(labels()).not.toContain("Copy with source");
    expect(root.querySelector(".sec-title")).toBeNull();
    document.getSelection()?.selectAllChildren(reader.querySelector("p") as Element);
    act(() => { render(null, root); render(h(PageActions, { tabId: "a", onDone: vi.fn() }), root); });
    expect(labels()).toContain("Copy with source");
    expect(root.querySelector(".sec-title")?.textContent).toBe("Text you selected");
  } finally { reader.remove(); document.getSelection()?.removeAllRanges(); }
});

it("offers Make an app from this after the recipe row while the lab is on, and hands over the selection", async () => {
  contextMenu("The ferry taught the town to wait.");
  expect(labels()).not.toContain("Make an app from this…");
  act(() => { makeAppSwitch.set(true); });
  try {
    const all = labels();
    expect(all[all.indexOf("Run a recipe on this page…") + 1]).toBe("Make an app from this…");
    await act(async () => { item("Make an app from this…").click(); });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0]?.[0]).toMatchObject({ intent: "make.app", data: { kind: "page", title: "Harbour", text: "The ferry taught the town to wait." } });
  } finally { act(() => { makeAppSwitch.set(false); }); }
});
