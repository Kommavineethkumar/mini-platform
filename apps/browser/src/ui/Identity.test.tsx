// Prompt 33: the identity a tab uses is on screen before the person navigates; the profile for new tabs can be picked with the
// keyboard alone; a project link with no profile here asks before it opens anywhere.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const ensureProfile = vi.fn(async (p: { id: string; name: string }) => ({ key: "prj-new", projectId: p.id, name: p.name, createdAt: 1 }));
const openIn = vi.fn(async () => "t9");
vi.mock("../profiles", () => ({ chooseNewTabIdentity: vi.fn(), clearProfile: vi.fn(), ensureProfile, openIn }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../mini", () => ({ standalone: false, mini: { context: {}, portal: { request: vi.fn() } } }));
vi.mock("../portalShare", () => ({ projectChoices: vi.fn(async () => []) }));
const PS = await import("../profileState");
const { IdentityChip, LinkAskDialog, ProfilePicker } = await import("./Identity");

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  PS.profiles.value = [{ key: "prj-acme", projectId: "prj_acme", name: "Acme launch", createdAt: 1 }, { key: "prj-beta", projectId: "prj_beta", name: "Beta", createdAt: 2 }];
  PS.newTabIdentity.value = { kind: "personal" };
  ensureProfile.mockClear(); openIn.mockClear();
});
afterEach(() => { render(null, root); root.remove(); });
const show = async (v: any) => { await act(async () => render(v, root)); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); };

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
    const list = root.querySelector('[role="listbox"]')!;
    expect(document.activeElement).toBe(list);
    expect(list.getAttribute("aria-activedescendant")).toBe("id-opt-0");
    await key(list, "ArrowDown");
    expect(list.getAttribute("aria-activedescendant")).toBe("id-opt-1");
    expect(root.querySelector("#id-opt-1")!.getAttribute("aria-selected")).toBe("true");
    await key(list, "Enter");
    expect(chose).toHaveBeenCalledWith({ kind: "project", key: "prj-acme" });
  });

  it("a digit picks directly", async () => {
    const chose = vi.fn();
    await show(h(ProfilePicker, { onChose: chose }));
    await key(root.querySelector('[role="listbox"]')!, "3");
    expect(chose).toHaveBeenCalledWith({ kind: "project", key: "prj-beta" });
  });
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

  it("claims one link destination and never opens a replaced link after setup", async () => {
    let ready!: (profile: Awaited<ReturnType<typeof ensureProfile>>) => void;
    const waiting = new Promise<Awaited<ReturnType<typeof ensureProfile>>>(resolve => { ready = resolve; });
    ensureProfile.mockReturnValueOnce(waiting);
    const onClose = vi.fn();
    const ask = { projectId: "prj_new", reason: "no_profile" as const };
    const button = (label: RegExp) => [...root.querySelectorAll("button")].find(b => label.test(b.textContent ?? ""))!;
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

  it("where profiles cannot be kept apart it offers Personal, said plainly, and no profile", async () => {
    await show(h(LinkAskDialog, { ask: { projectId: "prj_new", reason: "unsupported" }, url: "https://site.test/", onClose: () => {} }));
    expect(root.textContent).toMatch(/cannot keep a project's sign-ins apart/);
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.includes("Make a profile"))).toBe(false);
    const personal = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Open in Personal"))!;
    await act(async () => { personal.click(); });
    await vi.waitFor(() => expect(openIn).toHaveBeenCalledWith("https://site.test/", { kind: "personal" }));
  });
});
