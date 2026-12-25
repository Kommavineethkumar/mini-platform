// @vitest-environment happy-dom
// Settings › Models: an assistant's row has one button, the step it needs next, and the rest in its More menu; Remove asks first.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type AcpRegistration, type DetectedView } from "../../api/client";
import { must } from "../../testSupport";
import { useLoad } from "../common/hooks";
import { AcpRegistrations, DetectedAgents } from "./Models";
import { assistantSteps, assistantSub } from "./modelsLogic";
import { watchSignIn } from "../../state/signInWatch";

vi.mock("../../state/signInWatch", () => ({ watchSignIn: vi.fn() }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, acpRegistrations: vi.fn(), checkAcp: vi.fn(async () => ({})), signInAcp: vi.fn(), setAcpTurns: vi.fn(async () => ({})), removeAcp: vi.fn(async () => ({})), detected: vi.fn() } };
});

const STATUS = { checkedAt: 1, authMethodsOffered: false, models: ["sonnet", "opus"], usage: null };
const FAILED = { reason: "The runtime did not start.", at: 2 };
const reg = (over: Partial<AcpRegistration> = {}): AcpRegistration => ({ id: "acp_1", name: "Claude Code", allowTurns: true, canSignIn: true, status: STATUS, history: [], ...over });

describe("which step comes first", () => {
  it("reads a new one, turns on a ready one, and reads one in use again", () => {
    expect(assistantSteps(reg({ status: null, allowTurns: false }))).toEqual(["refresh", "signIn"]);
    expect(assistantSteps(reg({ allowTurns: false }))).toEqual(["enable", "refresh", "signIn"]);
    expect(assistantSteps(reg({ canSignIn: false }))).toEqual(["refresh", "disable"]);
  });
  it("signs in to one that could not be reached, and then reads it", () => {
    const row = reg({ checkError: FAILED });
    expect(assistantSteps(row)).toEqual(["signIn", "refresh", "disable"]);
    expect(assistantSteps(row, true)).toEqual(["refresh", "disable", "signIn"]);
    expect(assistantSteps(reg({ checkError: FAILED, canSignIn: false, allowTurns: false }))).toEqual(["refresh", "enable"]);
  });
  it("says why it could not be read, or how many models it has", () => {
    expect(assistantSub(reg({ checkError: FAILED }))).toBe("The last check failed. The assistant did not start.");
    expect(assistantSub(reg({ status: { ...STATUS, models: ["one"] } }))).toMatch(/^1 model · refreshed /);
    expect(assistantSub(reg({ status: null }))).toBe("Press Refresh to read its models.");
  });
});

describe("the row", () => {
  let root: HTMLElement;
  let list: AcpRegistration[];
  const toast = vi.fn(), openApp = vi.fn();
  function Page() { return h(AcpRegistrations, { registrations: useLoad(api.acpRegistrations, []), openApp, toast } as never); }
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  const mount = async (what: Parameters<typeof render>[0]) => { act(() => render(what, root)); await settle(); };
  const row = (id: string) => must(root.querySelector<HTMLElement>(`[data-setting="${id}"]`), id);
  const buttons = (id: string) => [...row(id).querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
  const press = async (el: HTMLElement | undefined | null, what: string) => { act(() => must(el, what).click()); await settle(); };
  const named = (scope: ParentNode, name: string) => [...scope.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const pick = async (id: string, name: string, item: string) => { await press(named(row(id), `More for ${name}`), "More"); await press(items().find((i) => i.textContent === item), item); };
  const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");

  beforeEach(() => {
    list = [reg(), reg({ id: "acp_2", name: "Pi", allowTurns: false })];
    vi.mocked(api.acpRegistrations).mockReset().mockImplementation(async () => [...list]);
    vi.mocked(api.removeAcp).mockReset().mockImplementation(async (id) => { list = list.filter((r) => r.id !== id); return {} as never; });
    vi.mocked(api.signInAcp).mockReset().mockResolvedValue({ sessionId: "s1", instruction: null } as never);
    vi.mocked(api.checkAcp).mockClear(); vi.mocked(api.setAcpTurns).mockClear(); toast.mockClear(); openApp.mockClear();
    root = document.createElement("div"); document.body.appendChild(root);
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

  it("shows one button and More, with the other steps in the menu and Remove last", async () => {
    await mount(h(Page, null));
    expect(buttons("acp_1")).toEqual(["Refresh", "More for Claude Code"]);
    expect(buttons("acp_2")).toEqual(["Turn on in Agent", "More for Pi"]);
    await press(named(row("acp_1"), "More for Claude Code"), "More");
    expect(items().map((i) => i.textContent)).toEqual(["Turn off in Agent", "Sign in", "Remove"]);
    await press(items()[0], "Turn off in Agent");
    expect(api.setAcpTurns).toHaveBeenCalledWith("acp_1", false);
  });

  it("offers Refresh once the person was sent to sign in", async () => {
    list = [reg({ checkError: FAILED })];
    await mount(h(Page, null));
    await press(named(row("acp_1"), "Sign in"), "Sign in");
    expect(openApp).toHaveBeenCalledWith("dev.mini.terminal", undefined, { sessionId: "s1" });
    expect(buttons("acp_1")[0]).toBe("Refresh");
    expect(watchSignIn).toHaveBeenCalledWith({ id: "acp_1", sessionId: "s1", name: "Claude Code", used: true });
  });

  it("asks before removing one, naming what goes, and keeps the question up when it fails", async () => {
    await mount(h(Page, null));
    await pick("acp_1", "Claude Code", "Remove");
    expect(api.removeAcp).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain("Remove Claude Code?");
    expect(dialog()?.textContent).toContain("forgets its models and usage");
    await press(named(must(dialog(), "the question"), "Cancel"), "Cancel");
    expect(api.removeAcp).not.toHaveBeenCalled();
    vi.mocked(api.removeAcp).mockRejectedValueOnce(new Error("No such ACP registration."));
    await pick("acp_1", "Claude Code", "Remove");
    await press(named(must(dialog(), "the question"), "Remove"), "Remove");
    expect(dialog()?.textContent).toContain("That assistant is no longer here.");
    const yes = must(named(must(dialog(), "the question"), "Remove"), "Remove");
    expect(yes.classList.contains("danger")).toBe(true);
    await press(yes, "Remove");
    expect(dialog()).toBeNull();
    expect(root.querySelector('[data-setting="acp_1"]')).toBeNull();
    expect(toast).toHaveBeenCalledWith("Claude Code removed.");
  });

  it("asks the same for one found on this computer", async () => {
    const view: DetectedView = { locked: false, envProviders: [], agents: [{ id: "claude", name: "Claude Code", binaryPath: "/b/claude", state: "ready", reason: null, registration: reg(), command: "claude", args: [] }] };
    vi.mocked(api.detected).mockResolvedValue(view);
    await mount(h(DetectedAgents, { openApp, toast } as never));
    await pick("detected-claude", "Claude Code", "Remove");
    expect(api.removeAcp).not.toHaveBeenCalled();
    await press(named(must(dialog(), "the question"), "Remove"), "Remove");
    expect(api.removeAcp).toHaveBeenCalledWith("acp_1");
    expect(toast).toHaveBeenCalledWith("Claude Code removed. Restore brings it back.");
  });
});
