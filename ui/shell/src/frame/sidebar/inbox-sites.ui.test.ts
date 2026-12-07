// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, sessions } from "../../state/store";
import { chosenSite, now, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { InboxList } from "./Inbox";
import { SitesList } from "./Sites";
import { sidebarCommand } from "./commands";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
const entry = (id: string, props: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, title: id, kind: "tab", ...props });
let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, manifest: { name: "Browser", capabilities: [] } } as never];
  sidebarEntries.value = []; sessions.value = []; chosenSite.value = null; now.value = 100;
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

it("selects real sites and keeps hostless entries accessible", () => {
  sidebarEntries.value = [entry("First", { url: "https://a.example/" }), entry("Second", { url: "https://b.example/" }), entry("Blank")];
  act(() => render(h(SitesList, { onMenu: vi.fn() }), root));
  expect(root.textContent).toContain("First");
  expect(root.textContent).toContain("Blank");
  act(() => { [...root.querySelectorAll(".sb-site")].find((b) => b.textContent?.includes("b.example"))!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  expect(chosenSite.value).toBe("b.example");
  expect(root.textContent).toContain("Second");
  expect(root.textContent).toContain("First");
  expect(root.textContent).toContain("Everything else");
});


it("collapses the chosen site to its heading and count, then opens it again", () => {
  sidebarEntries.value = [entry("First", { url: "https://a.example/" }), entry("Other", { url: "https://a.example/x" })];
  act(() => render(h(SitesList, { onMenu: vi.fn() }), root));
  const head = () => root.querySelector<HTMLButtonElement>("button.sb-sites-heading")!;
  expect(head().getAttribute("aria-expanded")).toBe("true");
  act(() => head().click());
  expect(head().getAttribute("aria-expanded")).toBe("false");
  expect(head().textContent).toContain("2 tabs");
  expect(root.textContent).not.toContain("First");
  act(() => head().click());
  expect(head().getAttribute("aria-expanded")).toBe("true");
  expect(root.textContent).toContain("First");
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
  sidebarEntries.value = [entry("Private item", { redacted: true, url: "https://secret.example/" })];
  sessions.value = [{ appId: "browser", id: "one", title: "Synthetic session" } as never];
  act(() => render(h(SitesList, { onMenu: vi.fn() }), root));
  expect(root.textContent).toContain("Private item");
  expect(root.textContent).not.toContain("secret.example");
  act(() => render(h(InboxList, { onMenu: vi.fn() }), root));
  expect(root.querySelector('[aria-label="Done Synthetic session (close)"]')).toBeNull();
});
