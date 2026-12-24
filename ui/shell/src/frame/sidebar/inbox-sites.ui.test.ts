// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, sessions } from "../../state/store";
import { now, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { InboxList } from "./Inbox";
import { sidebarCommand } from "./commands";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
const entry = (id: string, props: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, title: id, kind: "tab", ...props });
let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, manifest: { name: "Browser", capabilities: [] } } as never];
  sidebarEntries.value = []; sessions.value = []; now.value = 100;
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); });

it("opens and snoozes inbox entries without closing anything", () => {
  const e = entry("Open", { subtitle: "Real reason" });
  sidebarEntries.value = [e, entry("Later", { snoozedUntil: 1000 })];
  const onMenu = vi.fn();
  act(() => render(h(InboxList, { onMenu }), root));
  expect(root.textContent).toContain("Real reason");
  act(() => root.querySelector<HTMLButtonElement>('[aria-label="Open, Real reason"]')!.click());
  expect(sidebarCommand).toHaveBeenCalledWith(e, "activate");
  act(() => root.querySelector<HTMLButtonElement>('[aria-label="Snooze Open"]')!.click());
  expect(onMenu).toHaveBeenCalledWith(expect.objectContaining({ e, snooze: true }));
  act(() => [...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Later"))!.click());
  expect(root.textContent).toContain("Later");
  expect(sidebarCommand).not.toHaveBeenCalledWith(expect.anything(), "close");
});

it("is called what the layout is called, and a cut title can be read in its tip", () => {
  sidebarEntries.value = [entry("t", { title: "How tides work, and why the bay fills twice a day", url: "https://science.example/tides" })];
  act(() => render(h(InboxList, { onMenu: vi.fn() }), root));
  expect(root.querySelector(".sb-inbox-title")?.textContent).toBe("To do 1");
  expect(root.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe("To do list");
  expect(root.textContent).not.toContain("Inbox");
  expect(root.querySelector<HTMLElement>(".sb-inbox-open")?.title).toBe("How tides work, and why the bay fills twice a day\nscience.example");
});

it("offers direct Done only for supported open entries", () => {
  const tab = entry("Tab");
  sidebarEntries.value = [tab, entry("Task", { kind: "task" }), entry("Later tab", { snoozedUntil: 1000 })];
  act(() => render(h(InboxList, { onMenu: vi.fn() }), root));
  const done = root.querySelector<HTMLButtonElement>('[aria-label="Done Tab (close)"]');
  expect(done).not.toBeNull();
  expect(root.querySelector('[aria-label="Done Task (close)"]')).toBeNull();
  expect(sidebarCommand).not.toHaveBeenCalled();
  act(() => done!.click());
  expect(sidebarCommand).toHaveBeenCalledWith(tab, "close");
  act(() => [...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Later"))!.click());
  expect(root.querySelector('[aria-label="Done Later tab (close)"]')).toBeNull();
});

it("keeps redacted and synthetic entries safe", () => {
  // A redacted row reaches a list without its address (`redactedRow` in sdk/types/sidebarPrivacy.ts).
  sidebarEntries.value = [entry("Private item", { redacted: true })];
  sessions.value = [{ appId: "browser", id: "one", title: "Synthetic session" } as never];
  act(() => render(h(InboxList, { onMenu: vi.fn() }), root));
  expect(root.textContent).toContain("Private item");
  expect(root.querySelector('[aria-label="Done Synthetic session (close)"]')).toBeNull();
});

it("brings the row in use into sight when it is drawn and when another one takes over", () => {
  const seen: (string | undefined)[] = [];
  const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) { seen.push((this as HTMLElement).dataset.entry?.split("\u001f")[1]); });
  layout.value = { mode: 1, items: [{ id: "b", appId: "browser", viewId: "main", slot: "pane" }] } as never;
  focusedId.value = "b";
  const list = (on: string) => Array.from({ length: 60 }, (_, i) => entry(`t${i}`, { state: { active: `t${i}` === on } }));
  sidebarEntries.value = list("t40");
  act(() => render(h(InboxList, { onMenu: vi.fn() }), root));
  expect(seen).toEqual(["t40"]);
  act(() => { sidebarEntries.value = list("t5"); });
  expect(seen).toEqual(["t40", "t5"]);
  spy.mockRestore();
});
