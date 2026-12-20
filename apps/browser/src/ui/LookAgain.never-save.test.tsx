// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab, TabsState } from "../core/types";
import type { ChangeNote } from "../lookAgain";

const { save } = vi.hoisted(() => ({ save: vi.fn<(id: string, url: string) => Promise<string | null>>() }));
const changePanel = signal<string | null>(null);
const neverNotice = signal<{ tabId: string; host: string } | null>(null);
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const notes = signal<Record<string, ChangeNote>>({});
vi.mock("../state", () => ({ tabs }));
vi.mock("../mini", () => { throw new Error("Unexpected Mini host import"); });
vi.mock("../lookAgain", () => ({
  changePanel,
  neverNotice,
  noteFor: (tab?: Tab) => tab && notes.value[tab.id]?.url === tab.url ? notes.value[tab.id] : undefined,
  marksFor: () => null,
  neverKeepSite: save,
  closeChanges: () => { changePanel.value = null; },
}));
vi.mock("../lookAgainBefore", () => ({ showBefore: signal(false) }));
vi.mock("../lookAgainMarks", () => ({}));
vi.mock("../lookAgainReload", () => ({}));

const { LookAgainPanel } = await import("./LookAgain");

const a = { id: "a", url: "https://a.example.invalid/story" } as Tab;
const b = { id: "b", url: "https://b.example.invalid/story" } as Tab;
const tabNote = (tab: Tab, at = 2): ChangeNote => ({
  url: tab.url, profile: "", since: 1, at, seen: true, added: 1, removed: 0, changed: 0,
  entries: [{ kind: "added", text: "A visible changed passage." }],
});
const View = () => <LookAgainPanel tab={tabs.value.tabs.find(tab => tab.id === tabs.value.activeId)} />;
let root: HTMLElement;
const alert = () => root.querySelector('[role="alert"]');
const changeView = (tab: Tab | null) => act(() => {
  tabs.value = { tabs: [a, b], groups: [], activeId: tab?.id ?? null, rev: tabs.peek().rev + 1 };
  changePanel.value = tab?.id ?? null;
});
const clickAndHold = () => {
  let reject!: (why: Error) => void;
  save.mockImplementationOnce(() => new Promise((_resolve, refuse) => { reject = refuse; }));
  const button = root.querySelector<HTMLButtonElement>("button.la-never");
  expect(button?.textContent).toBe("Never keep this site");
  act(() => { button?.click(); });
  expect(typeof reject).toBe("function");
  return () => act(async () => { reject(new Error("Fake persistence refusal")); });
};

beforeEach(() => {
  save.mockReset();
  notes.value = { a: tabNote(a), b: tabNote(b) };
  root = document.createElement("div");
  document.body.append(root);
  changeView(a);
  act(() => { render(<View />, root); });
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
});

describe("Look Again site-preference feedback", () => {
  it("does not show a rejected save in another tab's open changes", async () => {
    const refuse = clickAndHold();
    changeView(b);
    expect(root.querySelector("button.la-never")?.getAttribute("title")).toContain("b.example.invalid");
    await refuse();
    expect(save).toHaveBeenCalledExactlyOnceWith(a.id, a.url);
    expect(alert()).toBeNull();
  });

  it("does not show a rejected save after closing and reopening the same changes", async () => {
    const refuse = clickAndHold();
    changeView(null);
    expect(root.querySelector(".la-panel")).toBeNull();
    changeView(a);
    expect(root.querySelector("button.la-never")).not.toBeNull();
    await refuse();
    expect(alert()).toBeNull();
  });

  it("shows a same-visit refusal and does not carry it to a replacement visit", async () => {
    await clickAndHold()();
    expect(alert()?.textContent).toBe("Browser couldn’t save that. Try again.");
    changeView(b);
    expect(alert()).toBeNull();
  });

  it("shows a same-visit refusal after an ordinary note update", async () => {
    const refuse = clickAndHold();
    act(() => { notes.value = { ...notes.peek(), a: { ...notes.peek().a, seenIds: ["visible"] } }; });
    await refuse();
    expect(alert()?.textContent).toContain("Try again");
  });
});
