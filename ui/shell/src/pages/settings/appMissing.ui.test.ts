// @vitest-environment happy-dom
// Where a setting needs an app that is not here or is switched off, the page says so plainly with a way there, and shows no error.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HostError, api, type AcpRegistration, type ShellApp } from "../../api/client";
import { apps } from "../../state/store";
import { must } from "../../testSupport";
import { useLoad } from "../common/hooks";
import { AcpRegistrations, DetectedAgents } from "./Models";
import { VoiceSettings } from "./Voice";
import { VOICE_APP_ID } from "./voiceModel";

const reg: AcpRegistration = { id: "acp_1", name: "Claude Code", allowTurns: false, canSignIn: true, status: null, checkError: { reason: "Not signed in.", at: 1 }, history: [] };
const noTerminal = () => new HostError(422, { code: "unsupported_role", message: "Sign-in requires Mini Terminal on the runtime host." });

let root: HTMLDivElement;
const navigate = vi.fn(), openApp = vi.fn(), toast = vi.fn();
const button = (name: string) => must([...root.querySelectorAll("button")].find((b) => b.textContent === name), name);
const mount = (what: Parameters<typeof render>[0]) => act(async () => { render(what, root); });
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); vi.clearAllMocks(); });
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; vi.restoreAllMocks(); });

describe("an app a setting needs", () => {
  it("is offered from the Library when it is not installed", async () => {
    await mount(h(VoiceSettings, { navigate, openApp, toast }));
    expect(root.textContent).toContain("Voice is not installed");
    act(() => button("Open Library").click());
    expect(navigate).toHaveBeenCalledWith("library", { tab: "apps", sub: "" });
  });
  it("is said to be turned off when it is only switched off, and leads to its own page", async () => {
    apps.value = [{ id: VOICE_APP_ID, enabled: false, manifest: { name: "Voice" } } as ShellApp];
    await mount(h(VoiceSettings, { navigate, openApp, toast }));
    expect(root.textContent).toContain("Voice is turned off");
    expect(root.textContent).not.toContain("not installed");
    act(() => button("Show Voice in the Library").click());
    expect(navigate).toHaveBeenCalledWith("library", { appId: VOICE_APP_ID });
  });
});

describe("Sign in without Terminal", () => {
  it("says what to get instead of an error, for an assistant that was added", async () => {
    vi.spyOn(api, "acpRegistrations").mockResolvedValue([reg]);
    vi.spyOn(api, "signInAcp").mockRejectedValue(noTerminal());
    const Page = () => h(AcpRegistrations, { registrations: useLoad(api.acpRegistrations, []), openApp, navigate, toast });
    await mount(h(Page, null));
    await vi.waitFor(() => button("Sign in"));
    act(() => button("Sign in").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Terminal is not installed"));
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(root.textContent).not.toContain("runtime host");
    expect(openApp).not.toHaveBeenCalled();
  });
  it("does not say Terminal is missing when it is here and the host cannot run it", async () => {
    apps.value = [{ id: "dev.mini.terminal", enabled: true, manifest: { name: "Terminal" } } as ShellApp];
    vi.spyOn(api, "acpRegistrations").mockResolvedValue([reg]);
    vi.spyOn(api, "signInAcp").mockRejectedValue(noTerminal());
    const Page = () => h(AcpRegistrations, { registrations: useLoad(api.acpRegistrations, []), openApp, navigate, toast });
    await mount(h(Page, null));
    await vi.waitFor(() => button("Sign in"));
    act(() => button("Sign in").click());
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Sign-in needs Terminal, which cannot run here."));
    expect(root.textContent).not.toContain("not installed");
  });
  it("still shows an error that is one", async () => {
    vi.spyOn(api, "detected").mockResolvedValue({ locked: false, envProviders: [], agents: [{ id: "claude", name: "Claude Code", binaryPath: "/b", state: "unreachable", reason: null, registration: reg, command: "claude", args: [] }] });
    vi.spyOn(api, "signInAcp").mockRejectedValue(new HostError(500, { code: "invalid_input", message: "Sign in did not start." }));
    await mount(h(DetectedAgents, { openApp, navigate, toast }));
    await vi.waitFor(() => button("Sign in"));
    act(() => button("Sign in").click());
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Sign in did not start."));
    expect(root.textContent).not.toContain("Terminal is not installed");
  });
});

it("an error inside a card keeps clear of the card's edge", () => {
  expect(readFileSync(join(import.meta.dirname, "settingsUi.css"), "utf8")).toMatch(/\.set-group > \.mini-error-note \{ margin: var\(--sp-1\) 0 var\(--sp-35\); \}/);
});
