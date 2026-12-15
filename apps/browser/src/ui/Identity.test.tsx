// Prompt 33: the identity a tab uses is on screen before the person navigates; the profile for new tabs can be picked with the
// keyboard alone; a project link with no profile here asks before it opens anywhere.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

import type { ProjectChoice } from "../portalShare";

const context: { account?: string; workspace?: string } = {};
const browserAppId = "dev.mini.browser";
type ProfileStorageChange = { appId: string; workspace: string; key: string };
const contextHandlers = new Set<() => void>();
const storageHandlers = new Set<(event: ProfileStorageChange) => void>();
const notifyContext = () => { for (const handler of [...contextHandlers]) handler(); };
const notifyStorage = (event: ProfileStorageChange) => { for (const handler of [...storageHandlers]) handler(event); };
const projectChoices = vi.fn(async (): Promise<ProjectChoice[]> => []);
const ensureProfile = vi.fn(async (p: { id: string; name: string }) => ({ key: "prj-new", projectId: p.id, name: p.name, createdAt: 1 }));
const clearProfile = vi.fn(async (_key: string, _opts: { remove: boolean }) => ({ closed: 0, engines: [] as string[] }));
const openIn = vi.fn(async () => "t9");
const chooseNewTabIdentity = vi.fn(async (_choice: unknown): Promise<{ others: number; label: string; outcome: "saved" | "unconfirmed" | "superseded" }> =>
  ({ others: 0, label: "Acme launch", outcome: "saved" }));
vi.mock("../profiles", () => ({ chooseNewTabIdentity, clearProfile, ensureProfile, openIn }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../mini", () => ({ standalone: false, mini: { context, app: { id: browserAppId }, portal: { request: vi.fn() },
  on: (name: string, callback: (event?: ProfileStorageChange) => void) => {
    if (name === "context") contextHandlers.add(callback);
    if (name === "storage.changed") storageHandlers.add(callback);
    return () => { contextHandlers.delete(callback); storageHandlers.delete(callback); };
  },
} }));
vi.mock("../portalShare", () => ({ projectChoices }));
const PS = await import("../profileState");
const { quietToast } = await import("../live");
const { AddProfileDialog, ClearProfileDialog, IdentityChip, IdentityPanel, LinkAskDialog, ProfilePicker } = await import("./Identity");

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  PS.profiles.value = [{ key: "prj-acme", projectId: "prj_acme", name: "Acme launch", createdAt: 1 }, { key: "prj-beta", projectId: "prj_beta", name: "Beta", createdAt: 2 }];
  PS.newTabIdentity.value = { kind: "personal" };
  ensureProfile.mockClear(); openIn.mockClear(); clearProfile.mockClear(); projectChoices.mockReset(); delete context.account; delete context.workspace;
});
afterEach(() => { render(null, root); root.remove(); });
const show = async (v: any) => { await act(async () => render(v, root)); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); };

const listbox = (scope: ParentNode = root): HTMLElement => {
  const el = scope.querySelector<HTMLElement>('[role="listbox"]');
  if (!el) throw new Error("no listbox");
  return el;
};

describe("the identity chip", () => {
  it("a new tab with nothing typed already says which profile it will sign in with", async () => {
    PS.newTabIdentity.value = { kind: "project", key: "prj-acme" };
    await show(h(IdentityChip, { tab: undefined, onOpen: () => {} }));
    const chip = root.querySelector(".id-chip")!;
    expect(chip.textContent).toContain("Acme launch");
    expect(chip.getAttribute("data-identity")).toBe("project-prj-acme");
    expect(chip.getAttribute("aria-label")).toMatch(/Profile: Acme launch\. .*sign-ins and site data stay in this project/);
  });

  it("an open tab shows its own profile, whatever new tabs use", async () => {
    PS.newTabIdentity.value = { kind: "project", key: "prj-acme" };
    await show(h(IdentityChip, { tab: { id: "t", url: "https://x.test/", title: "", pinned: false, private: false, agent: false, lastActive: 1, profile: "project-prj-beta" }, onOpen: () => {} }));
    expect(root.querySelector(".id-chip")!.textContent).toContain("Beta");
  });

  it("a tab whose profile is gone says so instead of naming another profile", async () => {
    await show(h(IdentityChip, { tab: { id: "t", url: "https://x.test/", title: "", pinned: false, private: false, agent: false, lastActive: 1, profile: "project-prj-gone" }, onOpen: () => {} }));
    const chip = root.querySelector(".id-chip")!;
    expect(chip.classList.contains("id-missing")).toBe(true);
    expect(chip.textContent).toContain("Missing project profile");
  });
});

describe("picking the profile for new tabs with the keyboard", () => {
  it("the list takes focus; arrows and Enter choose", async () => {
    const chose = vi.fn();
    await show(h(ProfilePicker, { onChose: chose }));
    const list = listbox();
    expect(document.activeElement).toBe(list);
    expect(list.getAttribute("aria-activedescendant")).toBe("id-opt-0");
    await key(list, "ArrowDown");
    expect(list.getAttribute("aria-activedescendant")).toBe("id-opt-1");
    expect(root.querySelector("#id-opt-1")!.getAttribute("aria-selected")).toBe("true");
    await key(list, "Enter");
    expect(chose).toHaveBeenCalledWith({ kind: "project", key: "prj-acme" });
  });

  it("does not switch the default profile from composing or held keys", async () => {
    const chose = vi.fn();
    await show(h(ProfilePicker, { onChose: chose }));
    const list = listbox();
    const press = (key: string, init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      list.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await act(() => {
      expect(press("3", { isComposing: true })).toBe(false);
      expect(press("Enter", { keyCode: 229 })).toBe(false);
      press("2", { repeat: true });
      press("Enter", { repeat: true });
    });
    expect(chose).not.toHaveBeenCalled();
    await act(() => { press("ArrowDown", { repeat: true }); });
    expect(list.getAttribute("aria-activedescendant")).toBe("id-opt-1");
    await key(list, "Enter");
    expect(chose).toHaveBeenCalledExactlyOnceWith({ kind: "project", key: "prj-acme" });
  });

  it("keeps the highlighted profile when a refreshed list reorders it", async () => {
    const chose = vi.fn();
    await show(h(ProfilePicker, { onChose: chose }));
    const list = listbox();
    await key(list, "ArrowDown");
    await act(() => {
      PS.profiles.value = PS.profiles.value.map(p => p.key === "prj-acme" ? { ...p, name: "Renamed launch" } : p);
    });
    await key(list, "Enter");
    expect(chose).toHaveBeenCalledExactlyOnceWith({ kind: "project", key: "prj-acme" });
  });

  it("does not substitute another project after the highlighted profile is removed", async () => {
    const chose = vi.fn();
    await show(h(ProfilePicker, { onChose: chose }));
    const list = listbox();
    await key(list, "ArrowDown");
    await act(() => {
      PS.profiles.value = PS.profiles.value.filter(p => p.key !== "prj-acme");
    });
    await key(list, "Enter");
    expect(chose).not.toHaveBeenCalled();
    expect(list.hasAttribute("aria-activedescendant")).toBe(false);
    await key(list, "End");
    await key(list, "Enter");
    expect(chose).toHaveBeenCalledExactlyOnceWith({ kind: "project", key: "prj-beta" });
  });

  it.each(["click", "Enter", "2"] as const)("does not choose a removed rendered profile via %s before repaint", async (method) => {
    const chose = vi.fn();
    await show(h(ProfilePicker, { onChose: chose }));
    const list = listbox();
    await key(list, "ArrowDown");
    const old = root.querySelector<HTMLElement>("#id-opt-1");
    expect(old?.textContent).toContain("Acme launch");
    expect(list.getAttribute("aria-activedescendant")).toBe("id-opt-1");
    await act(() => {
      PS.profiles.value = PS.profiles.value.filter(p => p.key !== "prj-acme");
      if (method === "click") old?.click();
      else list.dispatchEvent(new KeyboardEvent("keydown", { key: method, bubbles: true }));
    });
    expect(chose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(list);
    await key(list, "End");
    await key(list, "Enter");
    expect(chose).toHaveBeenCalledExactlyOnceWith({ kind: "project", key: "prj-beta" });
  });

  it("a digit picks directly", async () => {
    const chose = vi.fn();
    await show(h(ProfilePicker, { onChose: chose }));
    await key(listbox(), "3");
    expect(chose).toHaveBeenCalledWith({ kind: "project", key: "prj-beta" });
  });
});

it.each([
  { outcome: "saved", message: "New tabs open in Acme launch." },
  { outcome: "unconfirmed", message: "New tabs open in Acme launch now, but Browser couldn’t confirm this choice will be remembered." },
  { outcome: "superseded", message: null },
] as const)("shows only the matching profile save receipt ($outcome)", async ({ outcome, message }) => {
  const toast = vi.mocked(quietToast);
  toast.mockClear();
  chooseNewTabIdentity.mockImplementationOnce(async () => ({ others: 0, label: "Acme launch", outcome }));
  const onClose = vi.fn();
  await show(h(IdentityPanel, { tab: undefined, x: 0, y: 0, onClose, onAdd: vi.fn(), onClear: vi.fn() }));
  await key(listbox(document), "2");
  expect(onClose).toHaveBeenCalledTimes(1);
  if (message) expect(toast).toHaveBeenCalledExactlyOnceWith(message);
  else expect(toast).not.toHaveBeenCalled();
});

it("chooses the profile reached by rapid navigation and Enter in the same turn", async () => {
  chooseNewTabIdentity.mockClear();
  const onClose = vi.fn();
  await show(h(IdentityPanel, { tab: undefined, x: 0, y: 0, onClose, onAdd: vi.fn(), onClear: vi.fn() }));
  const list = listbox(document);
  function press(key: string) {
    list.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  }
  await act(async () => {
    press("ArrowDown");
    press("ArrowDown");
    press("Enter");
  });
  expect(chooseNewTabIdentity).toHaveBeenCalledExactlyOnceWith({ kind: "project", key: "prj-beta" });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it.each([
  ["Command+2", "2", { metaKey: true }],
  ["Control+2", "2", { ctrlKey: true }],
  ["Alt+Enter", "Enter", { altKey: true }],
  ["Shift+Space", " ", { shiftKey: true }],
] as const)("leaves %s alone in the profile panel", async (_label, k, modifiers) => {
  chooseNewTabIdentity.mockClear();
  const onClose = vi.fn();
  await show(h(IdentityPanel, { tab: undefined, x: 0, y: 0, onClose, onAdd: vi.fn(), onClear: vi.fn() }));
  const list = listbox(document);
  const reachedWindow = vi.fn();
  window.addEventListener("keydown", reachedWindow);
  const event = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...modifiers });
  try {
    await act(() => { list.dispatchEvent(event); });
    expect(chooseNewTabIdentity).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(list.getAttribute("aria-activedescendant")).toBe("id-opt-0");
    expect(event.defaultPrevented).toBe(false);
    expect(reachedWindow).toHaveBeenCalledExactlyOnceWith(event);
  } finally {
    window.removeEventListener("keydown", reachedWindow);
  }
  await key(list, "2");
  expect(chooseNewTabIdentity).toHaveBeenCalledExactlyOnceWith({ kind: "project", key: "prj-acme" });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("does not change the default profile from a dismissed profile panel", async () => {
  chooseNewTabIdentity.mockClear();
  const onClose = vi.fn();
  const mount = () => show(h(IdentityPanel, { tab: undefined, x: 0, y: 0, onClose, onAdd: vi.fn(), onClear: vi.fn() }));
  await mount();
  const oldList = listbox(document);
  await act(() => {
    oldList.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    oldList.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }));
  });
  expect(chooseNewTabIdentity).not.toHaveBeenCalled();
  await show(null);
  await mount();
  await key(listbox(document), "2");
  expect(chooseNewTabIdentity).toHaveBeenCalledExactlyOnceWith({ kind: "project", key: "prj-acme" });
});

describe("a project link with no profile here", () => {
  it("asks, and opens only where the person says", async () => {
    const close = vi.fn();
    await show(h(LinkAskDialog, { ask: { projectId: "prj_new", projectName: "New work", reason: "no_profile" }, url: "https://site.test/doc", onClose: close }));
    expect(root.textContent).toContain("has no profile on this computer");
    expect(openIn).not.toHaveBeenCalled();
    const make = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Make a profile for New work"))!;
    await act(async () => { make.click(); });
    await vi.waitFor(() => expect(openIn).toHaveBeenCalledWith("https://site.test/doc", { kind: "project", key: "prj-new" }));
    expect(ensureProfile).toHaveBeenCalledWith({ id: "prj_new", name: "New work" });
  });

  it("keeps the row in another app the link was followed from (Kin) on the tab it opens", async () => {
    const close = vi.fn();
    const openedBy = { appId: "dev.mini.terminal", id: "s1" };
    await show(h(LinkAskDialog, { ask: { projectId: "prj_new", reason: "no_profile" }, url: "https://site.test/doc", openedBy, onClose: close }));
    const personal = [...root.querySelectorAll("button")].find((b) => /^Open in Personal$/.test(b.textContent ?? "")) as HTMLButtonElement;
    await act(async () => { personal.click(); });
    await vi.waitFor(() => expect(openIn).toHaveBeenCalledWith("https://site.test/doc", { kind: "personal" }, { openedBy }));
  });

  it("retires both project link choices as soon as Cancel is clicked", async () => {
    const onClose = vi.fn();
    const ask = { projectId: "prj_new", reason: "no_profile" as const };
    const view = () => h(LinkAskDialog, { ask, url: "https://project.test/doc", onClose });
    const button = (label: RegExp) => [...root.querySelectorAll("button")].find(b => label.test(b.textContent ?? "")) as HTMLButtonElement;
    await show(view());
    const cancel = button(/^Cancel$/), personal = button(/^Open in Personal$/), project = button(/^Make a profile/);
    await act(() => { cancel.click(); personal.click(); project.click(); cancel.click(); });
    expect(openIn).not.toHaveBeenCalled();
    expect(ensureProfile).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    await show(null);
    await show(view());
    await act(async () => button(/^Open in Personal$/).click());
    expect(openIn).toHaveBeenCalledExactlyOnceWith("https://project.test/doc", { kind: "personal" });
  });

  it("claims one link destination and never opens a replaced link after setup", async () => {
    let ready!: (profile: Awaited<ReturnType<typeof ensureProfile>>) => void;
    const waiting = new Promise<Awaited<ReturnType<typeof ensureProfile>>>(resolve => { ready = resolve; });
    ensureProfile.mockReturnValueOnce(waiting);
    const onClose = vi.fn();
    const ask = { projectId: "prj_new", reason: "no_profile" as const };
    const button = (label: RegExp) => [...root.querySelectorAll("button")].find(b => label.test(b.textContent ?? "")) as HTMLButtonElement;
    await show(h(LinkAskDialog, { ask, url: "https://first.test/", onClose }));
    const make = button(/^Make a profile/), personal = button(/^Open in Personal$/), cancel = button(/^Cancel$/);
    await act(() => { make.click(); make.click(); personal.click(); cancel.click(); });
    try {
      expect(ensureProfile).toHaveBeenCalledTimes(1);
      expect(openIn).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      await show(h(LinkAskDialog, { ask, url: "https://second.test/", onClose }));
    } finally {
      await act(async () => { ready({ key: "prj-new", projectId: "prj_new", name: "New", createdAt: 1 }); await waiting; });
    }
    expect(openIn).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await act(() => button(/^Open in Personal$/).click());
    await vi.waitFor(() => expect(openIn).toHaveBeenCalledExactlyOnceWith("https://second.test/", { kind: "personal" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(["before a choice", "during setup and back"] as const)("retires a project link review when its workspace changes %s", async (when) => {
    context.workspace = "workspace-first";
    const onClose = vi.fn();
    const ask = { projectId: "prj_new", reason: "no_profile" as const };
    const url = "https://project-link.fixture.invalid/document";
    const view = () => h(LinkAskDialog, { ask, url, onClose });
    const button = (label: RegExp) => [...root.querySelectorAll("button")].find(b => label.test(b.textContent ?? "")) as HTMLButtonElement;
    let finish!: (profile: Awaited<ReturnType<typeof ensureProfile>>) => void;
    const held = new Promise<Awaited<ReturnType<typeof ensureProfile>>>(resolve => { finish = resolve; });
    const fixture = { key: "prj-new", projectId: "prj_new", name: "New", createdAt: 1 };
    await show(view());
    const make = button(/^Make a profile/), personal = button(/^Open in Personal$/);
    try {
      if (when !== "before a choice") {
        ensureProfile.mockReturnValueOnce(held);
        await act(() => { make.click(); });
        expect(ensureProfile).toHaveBeenCalledOnce();
      }
      await act(() => {
        context.workspace = "workspace-second"; notifyContext();
        if (when === "during setup and back") { context.workspace = "workspace-first"; notifyContext(); }
        personal.click(); make.click();
      });
      await act(async () => { finish(fixture); await held; });
      expect(openIn).not.toHaveBeenCalled();
      expect(ensureProfile).toHaveBeenCalledTimes(when === "before a choice" ? 0 : 1);
      expect(onClose).not.toHaveBeenCalled();
      expect(root.querySelector('[role="alert"]')?.textContent).toBe("The workspace changed. Reopen the link to review where it should open.");
      expect(button(/^Open in Personal$/)).toBeUndefined();
      await act(() => { button(/^Close$/).click(); });
      expect(onClose).toHaveBeenCalledOnce();
      await show(null);
      await show(view());
      await act(() => { button(/^Open in Personal$/).click(); });
      expect(openIn).toHaveBeenCalledExactlyOnceWith(url, { kind: "personal" });
    } finally { finish(fixture); }
  });

  it("where profiles cannot be kept apart it offers Personal, said plainly, and no profile", async () => {
    await show(h(LinkAskDialog, { ask: { projectId: "prj_new", reason: "unsupported" }, url: "https://site.test/", onClose: () => {} }));
    expect(root.textContent).toMatch(/cannot keep a project's sign-ins apart/);
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.includes("Make a profile"))).toBe(false);
    const personal = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Open in Personal"))!;
    await act(async () => { personal.click(); });
    await vi.waitFor(() => expect(openIn).toHaveBeenCalledWith("https://site.test/", { kind: "personal" }));
  });
});

describe("clear a project profile", () => {
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  const checkbox = () => root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;

  it("uses the current checkbox once and ignores a late clear after the dialog is replaced", async () => {
    let finish!: (result: Awaited<ReturnType<typeof clearProfile>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof clearProfile>>>(resolve => { finish = resolve; });
    clearProfile.mockReturnValueOnce(pending);
    const onClose = vi.fn();
    await show(h(ClearProfileDialog, { profileKey: "prj-acme", onClose }));
    try {
      await act(() => { checkbox().click(); button("Clear profile").click(); button("Clear profile").click(); button("Cancel").click(); });
      expect(clearProfile).toHaveBeenCalledExactlyOnceWith("prj-acme", { remove: true });
      expect(onClose).not.toHaveBeenCalled();
      expect(checkbox().disabled).toBe(true);
      await show(h(ClearProfileDialog, { profileKey: "prj-beta", onClose }));
    } finally {
      await act(async () => { finish({ closed: 1, engines: [] }); await pending; });
    }
    expect(onClose).not.toHaveBeenCalled();
    expect(checkbox().checked).toBe(false);
    await act(() => button("Clear profile").click());
    expect(clearProfile).toHaveBeenLastCalledWith("prj-beta", { remove: false });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("retires the old Browser profile clear as soon as Cancel is clicked", async () => {
    const onClose = vi.fn();
    await show(h(ClearProfileDialog, { profileKey: "prj-acme", onClose }));
    const cancel = button("Cancel"), stale = button("Clear profile");
    await act(() => { cancel.click(); stale.click(); cancel.click(); });
    expect(clearProfile).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    await show(null);
    await show(h(ClearProfileDialog, { profileKey: "prj-acme", onClose }));
    await act(async () => button("Clear profile").click());
    expect(clearProfile).toHaveBeenCalledExactlyOnceWith("prj-acme", { remove: false });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it.each(["missing", "recreated with the same key"] as const)("retires Clear profile before repaint when the reviewed profile is %s", async (change) => {
    const original = PS.profiles.peek().slice();
    const onClose = vi.fn();
    await show(h(ClearProfileDialog, { profileKey: "prj-acme", onClose }));
    const clear = button("Clear profile");
    await act(() => {
      PS.profiles.value = change === "missing"
        ? original.slice(1)
        : [{ ...original[0], createdAt: original[0].createdAt + 1 }, original[1]];
      expect(clear.isConnected).toBe(true);
      clear.click();
    });

    expect(clearProfile).not.toHaveBeenCalled();
    expect(button("Clear profile").disabled).toBe(true);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Close and reopen");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not rearm an old clear when an observed removal returns with identical fields", async () => {
    const original = PS.profiles.peek().slice();
    const onClose = vi.fn();
    const view = () => h(ClearProfileDialog, { profileKey: "prj-acme", onClose });
    await show(view());
    await act(() => { PS.profiles.value = original.slice(1); });
    await act(() => { PS.profiles.value = original.map((profile) => ({ ...profile })); });
    button("Clear profile").click();
    expect(clearProfile).not.toHaveBeenCalled();
    expect(button("Clear profile").disabled).toBe(true);
    await show(null);
    await show(view());
    await act(async () => button("Clear profile").click());
    expect(clearProfile).toHaveBeenCalledExactlyOnceWith("prj-acme", { remove: false });
  });

  it("retires an equal-timestamp clear on the exact inventory change, not on an unrelated change or equal clone", async () => {
    context.workspace = "local:profile-review";
    const event = { appId: browserAppId, workspace: context.workspace, key: "browser.profiles" };
    const original = PS.profiles.peek().slice();
    await show(h(ClearProfileDialog, { profileKey: "prj-acme", onClose: vi.fn() }));
    await act(() => {
      notifyStorage({ ...event, appId: "dev.mini.other" });
      notifyStorage({ ...event, workspace: "local:other" });
      notifyStorage({ ...event, key: "browser.newTabProfile" });
      PS.profiles.value = original.map((profile) => ({ ...profile }));
    });
    expect(button("Clear profile").disabled).toBe(false);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    const clear = button("Clear profile");
    await act(() => {
      notifyStorage(event);
      PS.profiles.value = original.map((profile) => ({ ...profile }));
      clear.click();
    });
    expect(clearProfile).not.toHaveBeenCalled();
    expect(button("Clear profile").disabled).toBe(true);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Close and reopen");
  });

  it("still finishes an accepted removal when its own inventory update becomes visible", async () => {
    context.workspace = "local:profile-review";
    const event = { appId: browserAppId, workspace: context.workspace, key: "browser.profiles" };
    const original = PS.profiles.peek().slice();
    const onClose = vi.fn();
    const toast = vi.mocked(quietToast);
    toast.mockClear();
    let finish!: (result: Awaited<ReturnType<typeof clearProfile>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof clearProfile>>>(resolve => { finish = resolve; });
    clearProfile.mockReturnValueOnce(pending);
    await show(h(ClearProfileDialog, { profileKey: "prj-acme", onClose }));
    try {
      await act(() => { checkbox().click(); button("Clear profile").click(); });
      expect(clearProfile).toHaveBeenCalledExactlyOnceWith("prj-acme", { remove: true });
      await act(() => {
        notifyStorage(event);
        PS.profiles.value = original.slice(1);
      });
      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      await act(async () => { finish({ closed: 1, engines: [] }); await pending; });
      expect(toast).toHaveBeenCalledExactlyOnceWith("Acme launch was cleared; 1 tab closed.");
      expect(onClose).toHaveBeenCalledOnce();
    } finally { finish({ closed: 1, engines: [] }); }
  });

  it("preserves the checked option and requires an explicit retry after refusal", async () => {
    clearProfile.mockRejectedValueOnce(new Error("Unavailable"));
    const onClose = vi.fn();
    await show(h(ClearProfileDialog, { profileKey: "prj-acme", onClose }));
    await act(() => { checkbox().click(); button("Clear profile").click(); });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("Unavailable"));
    expect(checkbox().checked).toBe(true);
    expect(clearProfile).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    await act(() => button("Clear profile").click());
    expect(clearProfile).toHaveBeenCalledTimes(2);
    expect(clearProfile).toHaveBeenLastCalledWith("prj-acme", { remove: true });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("adding a project profile", () => {
  const choice = (id: string, name: string): ProjectChoice => ({
    orgId: "org", orgName: "Example", workspaceId: "workspace", workspaceName: "Test",
    projectId: id, projectName: name,
  });
  const button = (row: string) => [...root.querySelectorAll('[role="listitem"]')]
    .find(el => el.textContent?.includes(row))!.querySelector("button")!;

  it.each([false, true])("reports the loaded project list with existing profiles: %s", async (allProfiled) => {
    context.account = "first";
    const projects = allProfiled ? [choice("prj_acme", "Acme launch")] : [];
    let resolveProjects!: (value: ProjectChoice[]) => void;
    const pending = new Promise<ProjectChoice[]>(resolve => { resolveProjects = resolve; });
    projectChoices.mockReturnValueOnce(pending);
    const onClose = vi.fn(), onMade = vi.fn();
    const none = "No projects are listed for this account.";
    const matched = "Every project you belong to already has a profile here.";
    try {
      await show(h(AddProfileDialog, { onClose, onMade }));
      expect(root.textContent).toContain("Loading your projects");
      expect(root.textContent).not.toContain(none);
      expect(root.textContent).not.toContain(matched);
    } finally {
      await act(async () => { resolveProjects(projects); await pending; });
    }
    expect(root.textContent).toContain(allProfiled ? matched : none);
    expect(root.textContent).not.toContain(allProfiled ? none : matched);
    expect(root.textContent).not.toContain("Loading your projects");
    expect(root.textContent).not.toContain("Retry loading projects");
    expect(root.querySelector('[role="listitem"]')).toBeNull();
    expect(projectChoices).toHaveBeenCalledTimes(1);
    expect(ensureProfile).not.toHaveBeenCalled();
    expect(openIn).not.toHaveBeenCalled();
    expect(onMade).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(["Projects unavailable", ""])("does not describe a failed project read as empty (%j)", async (message) => {
    context.account = "first";
    projectChoices.mockRejectedValueOnce(new Error(message));
    const onClose = vi.fn(), onMade = vi.fn();
    await show(h(AddProfileDialog, { onClose, onMade }));
    expect(root.textContent).toContain("Retry loading projects");
    if (message) expect(root.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect(root.textContent).not.toContain("No projects are listed for this account.");
    expect(root.textContent).not.toContain("Every project you belong to already has a profile here.");
    expect(root.querySelector('[role="listitem"]')).toBeNull();
    expect(projectChoices).toHaveBeenCalledTimes(1);
    expect(ensureProfile).not.toHaveBeenCalled();
    expect(openIn).not.toHaveBeenCalled();
    expect(onMade).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(["failure", "success", "moved"] as const)("preserves keyboard place during project list Retry (%s)", async outcome => {
    context.account = "first";
    let finish!: (choices: ProjectChoice[]) => void, fail!: (error: Error) => void;
    const pending = new Promise<ProjectChoice[]>((resolve, reject) => { finish = resolve; fail = reject; });
    projectChoices.mockRejectedValueOnce(new Error("Projects unavailable")).mockReturnValueOnce(pending);
    const retry = () => [...root.querySelectorAll("button")].find(el => el.textContent === "Retry loading projects")!;
    await show(h(AddProfileDialog, { onClose: vi.fn() }));
    const first = retry();
    const close = [...root.querySelectorAll("button")].find(el => el.textContent === "Close")!;
    try {
      first.focus();
      await act(() => { first.click(); first.click(); });
      expect(projectChoices).toHaveBeenCalledTimes(2);
      expect(document.activeElement?.textContent).toBe("Loading your projects…");
      if (outcome === "moved") close.focus();
      await act(async () => {
        if (outcome === "success") finish([choice("one", "Available now")]);
        else fail(new Error("Still unavailable"));
        await pending.catch(() => undefined);
      });
      expect(document.activeElement).toBe(outcome === "moved" ? close : outcome === "success" ? root.querySelector('[aria-label="Available projects"]') : retry());
      expect(ensureProfile).not.toHaveBeenCalled();
    } finally { finish([]); }
  });

  it("recovers a failed project list in the same review without adding a profile", async () => {
    context.account = "first";
    projectChoices.mockRejectedValueOnce(new Error("Projects unavailable"));
    projectChoices.mockResolvedValueOnce([choice("one", "Available now")]);
    const onClose = vi.fn();
    await show(h(AddProfileDialog, { onClose }));
    expect(root.textContent).toContain("Projects unavailable");
    const retry = [...root.querySelectorAll("button")].find(el => el.textContent === "Retry loading projects");
    if (!retry) throw new Error("Missing Retry loading projects button");
    await act(async () => { retry.click(); retry.click(); });
    expect(projectChoices).toHaveBeenCalledTimes(2);
    expect(root.textContent).not.toContain("Projects unavailable");
    expect(button("Available now")).toBeDefined();
    expect(ensureProfile).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("claims one Add and leaves the next account's project list open after a late reply", async () => {
    context.account = "first";
    projectChoices.mockResolvedValueOnce([choice("one", "First project"), choice("two", "Second project")]);
    let finish!: (profile: Awaited<ReturnType<typeof ensureProfile>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof ensureProfile>>>(resolve => { finish = resolve; });
    ensureProfile.mockReturnValueOnce(pending);
    const onClose = vi.fn(), onMade = vi.fn();
    const view = () => h(AddProfileDialog, { onClose, onMade });
    await show(view());
    const first = button("First project"), second = button("Second project");
    try {
      await act(() => { first.click(); first.click(); second.click(); });
      expect(ensureProfile).toHaveBeenCalledExactlyOnceWith({ id: "one", name: "First project", orgName: "Example" });
      context.account = "next";
      projectChoices.mockResolvedValueOnce([choice("three", "Next account")]);
      await show(view());
      expect(root.textContent).not.toContain("First project");
    } finally {
      await act(async () => { finish({ key: "prj-one", projectId: "one", name: "First project", createdAt: 1 }); await pending; });
    }
    expect(onClose).not.toHaveBeenCalled();
    expect(onMade).not.toHaveBeenCalled();
    await act(async () => button("Next account").click());
    expect(ensureProfile).toHaveBeenLastCalledWith({ id: "three", name: "Next account", orgName: "Example" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not add a Browser profile from a closed review", async () => {
    context.account = "first";
    const onClose = vi.fn(), onMade = vi.fn();
    const view = () => h(AddProfileDialog, { onClose, onMade });
    projectChoices.mockResolvedValueOnce([choice("old", "Old project")]);
    await show(view());
    const add = button("Old project");
    const close = [...root.querySelectorAll("button")].find(b => b.textContent === "Close");
    if (!close) throw new Error("Missing Close button");
    await act(() => { close.click(); add.click(); close.click(); });
    expect(ensureProfile).not.toHaveBeenCalled();
    expect(onMade).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    await show(null);
    projectChoices.mockResolvedValueOnce([choice("new", "New project")]);
    await show(view());
    await act(async () => button("New project").click());
    expect(ensureProfile).toHaveBeenCalledExactlyOnceWith({ id: "new", name: "New project", orgName: "Example" });
    expect(onMade).toHaveBeenCalledExactlyOnceWith("prj-new");
  });

  it("does not create a profile from old choices before the new account paints", async () => {
    context.account = "first";
    projectChoices.mockResolvedValueOnce([choice("old", "Old project")]);
    await show(h(AddProfileDialog, { onClose: vi.fn() }));
    const add = button("Old project");
    context.account = "next";
    await act(() => add.click());
    expect(ensureProfile).not.toHaveBeenCalled();
  });
});
