// @vitest-environment happy-dom
// First run, rendered: Quick start (<15 s to a working Mini), zero-config models, the 1-click team portal, the non-blocking
// recovery key pill, and the client calls behind them (including graceful fallbacks for older hosts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CatalogEntry } from "@mini/types";
import { HostError, api, normalizeDiscovery, type DataProtectionStatus, type DetectedView, type ProviderDiscovery } from "../../api/client";
import { applyWorkspaceName, Done, ModelStep, OnboardingPage, PortalHelp } from "../onboarding";
import { DEFAULT_APPS, PROGRESS_KEY } from "../onboarding/logic";
import { setupDraft } from "../../state/setupDraft";
import { apps as appsSignal } from "../../state";
import { must } from "../../testSupport";

const entry = (id: string, o: Partial<CatalogEntry> = {}): CatalogEntry => ({ packageId: `dev.mini.${id}`, version: "1.0.0", name: must(id[0]).toUpperCase() + id.slice(1), publisher: "Mini", description: `${id} app`, category: "other", scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o });
const catalog = () => [...DEFAULT_APPS.map((id) => entry(id)), entry("engine.chromium")];
const dp = (o: Partial<DataProtectionStatus> = {}): DataProtectionStatus => ({ state: "ready", keystore: { backend: "x", level: "Standard", available: true }, recoveryPending: false, recovery: { acknowledged: false }, migration: { needed: false, unsealed: 0, running: false }, ...o });
const found: ProviderDiscovery = {
  runtimes: [{ kind: "ollama", label: "Ollama", baseUrl: "http://localhost:11434", reachable: true, models: ["llama3.3", "qwen3", "gemma3"] }, { kind: "lmstudio", label: "LM Studio", baseUrl: "http://localhost:1234", reachable: false, models: [] }],
};
const withEnvKey: DetectedView = { locked: false, agents: [], envProviders: [{ id: "env:ANTHROPIC_API_KEY", envVar: "ANTHROPIC_API_KEY", provider: "anthropic", name: "Anthropic", models: ["claude-x"], reason: null, coveredByOwn: false }] };

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  try { localStorage.removeItem(PROGRESS_KEY); } catch { /* none */ }
  vi.stubGlobal("WebSocket", class { onmessage?: any; onopen?: any; onclose?: any; onerror?: any; close() {} });
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const text = () => document.body.textContent ?? "";
const button = (label: string | RegExp) => [...document.querySelectorAll("button")].find((b) => (typeof label === "string" ? b.textContent?.trim() === label : label.test(b.textContent ?? "")));
const needButton = (label: string) => {
  const el = button(label);
  if (!el) throw new Error(`Missing button: ${label}`);
  return el;
};
/** The element `sel` finds, failing the test when there is none. */
const need = <T extends Element = HTMLElement>(sel: string): T => { const e = document.querySelector<T>(sel); if (!e) throw new Error(`nothing matches ${sel}`); return e; };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(() => { (el as HTMLElement).click(); }); };
/** Let loads, effects and the batched installs run (a few rounds: an effect can schedule more work). */
const settle = async (ms = 20) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const ctx = (o: Record<string, unknown> = {}) => ({ start: "me" as const, next: vi.fn(), back: vi.fn(), toast: vi.fn(), navigate: vi.fn(), info: { index: 2, total: 5 }, ...o });

/** Every button has a name, every radio says whether it is checked: a small ARIA audit of what is on screen. */
function auditAria() {
  const unnamed = [...document.querySelectorAll("button")].filter((b) => !(b.getAttribute("aria-label") || b.textContent?.trim()));
  expect(unnamed.map((b) => b.outerHTML.slice(0, 80))).toEqual([]);
  for (const r of document.querySelectorAll('[role="radio"],[role="checkbox"]')) expect(r.getAttribute("aria-checked")).toMatch(/^(true|false)$/);
}

function mockHost(o: { providers?: unknown[]; detected?: DetectedView; discovery?: ProviderDiscovery; review?: boolean; dp?: DataProtectionStatus } = {}) {
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "local:ws_1", name: "My Workspace" }], accounts: [], active: { workspace: "local:ws_1" } } as never);
  vi.spyOn(api, "apps").mockResolvedValue([]);
  vi.spyOn(api, "status").mockResolvedValue({ version: "1", role: "x", profile: "p", uptimeMs: 1, portals: [] });
  const rename = vi.spyOn(api, "updateLocalWorkspace").mockResolvedValue(undefined as never);
  const seed = vi.spyOn(api, "seedWorkspace").mockResolvedValue({ id: "local:ws_1", name: "Personal", folder: "/profile/workspaces/personal" });
  vi.spyOn(api, "createLocalWorkspace").mockResolvedValue({ id: "local:ws_2", name: "x" });
  vi.spyOn(api, "providers").mockResolvedValue((o.providers ?? []) as never);
  vi.spyOn(api, "detected").mockResolvedValue(o.detected ?? { locked: false, agents: [], envProviders: [] });
  const discover = vi.spyOn(api, "discoverProviders").mockResolvedValue(o.discovery ?? found);
  const auto = vi.spyOn(api, "autoConnectProvider").mockResolvedValue({ id: "p1", kind: "ollama", models: ["llama3.3"] });
  vi.spyOn(api, "catalog").mockResolvedValue(catalog());
  const install = vi.spyOn(api, "install").mockImplementation(async (source: any) => (o.review && source.packageId === "dev.mini.terminal"
    ? { status: "review", review: { reviewId: "r1", app: { id: "dev.mini.terminal", name: "Terminal", version: "1", publisher: "Mini" }, scope: { kind: "user" }, capabilities: [{ id: "host.pty", autoGranted: false }] } }
    : { status: "installed", app: { id: source.packageId } as never }));
  vi.spyOn(api, "dpStatus").mockResolvedValue(o.dp ?? dp());
  vi.spyOn(api, "dpRecoveryKey").mockResolvedValue({ pending: false });
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  return { rename, seed, discover, auto, install };
}

describe("Welcome and the opening steps", () => {
  it("opens on three path cards with For me as the open lead card and Quick start inside it", async () => {
    mockHost();
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    expect(text()).toContain("Welcome to Mini");
    const group = document.querySelector('[role="radiogroup"][aria-label="How do you want to use Mini"]');
    const radios = [...(group?.querySelectorAll('[role="radio"]') ?? [])];
    expect(radios.map((r) => r.textContent)).toEqual([expect.stringContaining("For me"), expect.stringContaining("Join my organisation"), expect.stringContaining("Set up a team portal")]);
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(need('[data-path="me"]').classList.contains("lead")).toBe(true);
    expect(need('[data-path="me"]').textContent).toContain("Recommended");
    expect(document.querySelector('[data-path="me"] [data-onb-quick]')).toBe(button("Quick start"));
    expect(document.querySelector('[data-path="me"] [data-onb-guided]')).toBe(button(/^Choose each step/));
    expect(document.querySelector('input[name="workspace-name"]')).toBeNull();
    auditAria();
  });

  it("moves between the cards with the arrow keys, and the chosen one is open in place, so Tab reaches its button", async () => {
    mockHost();
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    const radio = (v: string) => need<HTMLButtonElement>(`[data-path="${v}"] [role="radio"]`);
    const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    await key(radio("me"), "ArrowDown");
    expect(radio("org").getAttribute("aria-checked")).toBe("true");
    expect(radio("me").getAttribute("aria-checked")).toBe("false");
    expect([radio("me"), radio("org"), radio("portal")].map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    expect(document.activeElement).toBe(radio("org"));
    // For me's buttons are gone and Join has its own: a choice with nothing to press after it is a dead end for the keyboard.
    expect(button("Quick start")).toBeUndefined();
    expect(document.querySelector('[data-path="org"] [data-onb-continue="org"]')).not.toBeNull();
    expect(document.querySelector("[data-onb-path-open]")?.getAttribute("data-onb-path-open")).toBe("org");
    expect(need('[data-path="org"]').textContent).toContain("You see who invited you");
    expect(radio("org").getAttribute("aria-describedby")).toBe("onb-path-org");
    expect(text()).toContain("Welcome to Mini");
    await key(radio("org"), "End");
    expect(radio("portal").getAttribute("aria-checked")).toBe("true");
    await click(radio("portal"));
    expect(document.querySelector("[data-onb-path-open]")?.getAttribute("data-onb-path-open")).toBe("portal");
    await key(radio("portal"), "Home");
    expect(radio("me").getAttribute("aria-checked")).toBe("true");
    expect(button("Quick start")).toBeTruthy();
    auditAria();
  });

  it("Continue on Join my organisation walks that path: the name first, then joining, and nobody is asked twice who it is for", async () => {
    mockHost();
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    await click(document.querySelector('[data-path="org"] [role="radio"]'));
    await click(document.querySelector('[data-onb-continue="org"]'));
    expect(text()).not.toContain("Welcome to Mini");
    expect(document.querySelector('input[name="workspace-name"]')).not.toBeNull();
    await click(button(/^Continue/));
    await settle();
    expect(text()).toContain("Join your organisation");
    expect(document.querySelector("[data-mode]")).toBeNull();
    expect(JSON.parse(must(localStorage.getItem(PROGRESS_KEY)))).toMatchObject({ start: "org", step: "account" });
  });

  it("Enter on an open card runs its button: Set up a team portal continues", async () => {
    mockHost();
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    const radio = need<HTMLButtonElement>('[data-path="portal"] [role="radio"]');
    const enter = () => act(() => { radio.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await enter();
    expect(text()).toContain("Welcome to Mini");
    await enter();
    expect(text()).not.toContain("Welcome to Mini");
    expect(document.querySelector('input[name="workspace-name"]')).not.toBeNull();
  });

  it("makes Quick start the default: it is the primary action, Enter runs it, and the guided path stays named", async () => {
    const m = mockHost();
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    expect(document.querySelector("[data-onb-primary]")).toBe(button("Quick start"));
    expect(button(/^Choose each step/)?.classList.contains("primary")).toBe(false);
    expect(text()).toContain("Pick the workspace name, how Mini browses, the starter apps and the model yourself");
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(60);
    expect(m.seed).toHaveBeenCalledWith("local:ws_1");
    expect(m.install).toHaveBeenCalled();
  });

  it("Choose each step still opens the guided flow, and the Welcome copy names Quick start as the default", async () => {
    mockHost();
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    expect(text()).toContain("Quick start adds the starter apps");
    expect(text()).not.toContain("every built-in app");
    await click(button(/^Choose each step/));
    expect(text()).not.toContain("Welcome to Mini");
    expect(document.querySelector('input[name="workspace-name"]')).not.toBeNull();
  });

  it("on your own, the name leads straight to the choices about Mini: Welcome already asked who it is for", async () => {
    mockHost();
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    await click(button(/^Choose each step/));
    await click(button("Continue"));
    await settle();
    expect(text()).not.toContain("Working with a team?");
    expect(JSON.parse(must(localStorage.getItem(PROGRESS_KEY)))).toMatchObject({ start: "me", step: "engine" });
  });

  it("shows the typed name and the picked apps to the locked sidebar before applying them", async () => {
    mockHost();
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    await click(button(/^Choose each step/));
    const input = document.querySelector('input[name="workspace-name"]') as HTMLInputElement;
    await act(() => { input.value = "Studio"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(setupDraft.value).toMatchObject({ workspaceName: "Studio", apps: [] });
    await click(button("Continue"));
    await settle();
    // Saved: the sidebar reads the real name again.
    expect(setupDraft.value?.workspaceName).toBe("");
    await act(() => { render(null, root); });
    expect(setupDraft.value).toBeNull();

    localStorage.setItem(PROGRESS_KEY, JSON.stringify({ v: 1, start: "me", step: "apps" }));
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    await settle();
    expect(must(setupDraft.value).apps.map((a) => a.id).sort()).toEqual(DEFAULT_APPS.map((x) => `dev.mini.${x}`).sort());
    expect(new Set(must(setupDraft.value).apps.map((a) => a.state))).toEqual(new Set(["queued"]));
    await click(document.querySelector('[data-app="dev.mini.notes"]'));
    expect(must(setupDraft.value).apps.map((a) => a.id)).not.toContain("dev.mini.notes");
  });

  it("keeps both starter-app changes made before the picker repaints", async () => {
    const m = mockHost();
    localStorage.setItem(PROGRESS_KEY,JSON.stringify({ v:1,start:"me",step:"apps" }));
    await act(() => render(h(OnboardingPage,{ toast:vi.fn(),navigate:vi.fn(),openApp:vi.fn(),params:{} } as never),root));
    await settle();
    const notes = need<HTMLButtonElement>('[data-app="dev.mini.notes"]');
    const terminal = need<HTMLButtonElement>('[data-app="dev.mini.terminal"]');
    await act(() => { notes.click(); terminal.click(); });
    expect(notes.getAttribute("aria-checked")).toBe("false");
    expect(terminal.getAttribute("aria-checked")).toBe("false");
    expect(setupDraft.value?.apps.map(x=>x.id)).not.toContain("dev.mini.notes");
    expect(setupDraft.value?.apps.map(x=>x.id)).not.toContain("dev.mini.terminal");
    expect(m.install).not.toHaveBeenCalled();
  });

  it("does not put apps back if an old checkbox runs after Continue without apps", async () => {
    const m = mockHost();
    localStorage.setItem(PROGRESS_KEY,JSON.stringify({ v:1,start:"me",step:"apps" }));
    await act(() => render(h(OnboardingPage,{ toast:vi.fn(),navigate:vi.fn(),openApp:vi.fn(),params:{} } as never),root));
    await settle();
    const notes = need<HTMLButtonElement>('[data-app="dev.mini.notes"]');
    const skip = needButton("Continue without apps");
    await act(() => { skip.click(); notes.click(); });
    const progress = localStorage.getItem(PROGRESS_KEY);
    if (progress == null) throw new Error("Missing onboarding progress after Continue without apps");
    expect(JSON.parse(progress).apps).toEqual([]);
    expect(m.install).not.toHaveBeenCalled();
  });

  it("names the workspace, connects the local model it found, and installs the full starter pack as trusted first-party apps", async () => {
    const toast = vi.fn();
    const m = mockHost();
    await act(() => { render(h(OnboardingPage, { toast, navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    await click(button(/^Quick start/));
    await settle(60);
    await settle(60);
    expect(m.rename).toHaveBeenCalledWith("local:ws_1", { name: "Personal" });
    expect(m.seed).toHaveBeenCalledWith("local:ws_1");
    expect(m.discover).toHaveBeenCalled();
    expect(m.auto).toHaveBeenCalledWith({ kind: "ollama" });
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("Connected Ollama"));
    // Every bundled app, none of the engines, each with trustFirstParty.
    const ids = m.install.mock.calls.map((c) => (c[0] as { packageId: string }).packageId);
    expect(ids.sort()).toEqual(DEFAULT_APPS.map((x) => `dev.mini.${x}`).sort());
    for (const c of m.install.mock.calls) expect(c[1]).toEqual({ kind: "user", trustFirstParty: true });
    expect(document.querySelectorAll('.onb-row[data-state="installed"]')).toHaveLength(DEFAULT_APPS.length);
    expect(text()).toContain("You’re all set");
    expect(text()).toContain("What do you want to do first?");
    expect(JSON.parse(must(localStorage.getItem(PROGRESS_KEY)))).toMatchObject({ start: "me", step: "done", express: true });
    // The recovery key is offered, not required.
    expect(document.querySelector('[data-recovery="pending"]')?.textContent).toContain("Save recovery key");
    expect(button("Just look around")?.disabled).toBe(false);
    auditAria();
  });

  it("leaves an existing model alone", async () => {
    const m = mockHost({ providers: [{ id: "p", kind: "anthropic", models: ["x"] }] });
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    await click(button(/^Quick start/));
    await settle(60);
    await settle(60);
    expect(m.install).toHaveBeenCalled();
    expect(m.discover).not.toHaveBeenCalled();
    expect(m.auto).not.toHaveBeenCalled();
  });

  it("seeds the customised personal workspace when continuing", async () => {
    const m = mockHost();
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    await click(button(/^Choose each step/));
    await click(button("Continue"));
    await settle();
    expect(m.seed).toHaveBeenCalledWith("local:ws_1");
  });

  it("keeps an existing custom workspace folder", async () => {
    const m = mockHost();
    vi.mocked(api.contexts).mockResolvedValue({ local: [{ id: "local:ws_1", name: "Personal", folder: "/custom" }], accounts: [], active: { workspace: "local:ws_1" } } as never);
    await applyWorkspaceName("Personal");
    expect(m.seed).not.toHaveBeenCalled();
    expect(m.rename).not.toHaveBeenCalled();
  });

  it("Choose each step walks the steps, starting with the workspace name", async () => {
    mockHost();
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
    await click(button(/^Choose each step/));
    expect(text()).toContain("Name your workspace");
    expect(text()).toContain("Step 1 of 4");
    expect(JSON.parse(must(localStorage.getItem(PROGRESS_KEY)))).toMatchObject({ start: "me", step: "workspace" });
  });
});

describe("Done: install progress and review fallback", () => {
  it("falls back to the combined review when the host still asks for one", async () => {
    mockHost({ review: true });
    await act(() => { render(h(Done, { ...ctx({ info: { index: 5, total: 5 } }), picked: ["dev.mini.notes", "dev.mini.terminal"] }), root); });
    await settle(60);
    expect(must(document.querySelector('[data-app="dev.mini.notes"]')).getAttribute("data-state")).toBe("installed");
    expect(must(document.querySelector('[data-app="dev.mini.terminal"]')).getAttribute("data-state")).toBe("review");
    expect(text()).toContain("Review permissions");
    expect(document.querySelector('[aria-live="polite"]')).toBeTruthy();
  });

  it.each(["latest choice","Not now"] as const)("uses the exact current starter install review (%s)", async outcome => {
    mockHost({ review:true });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { headers: { "Content-Type": "application/json" } })));
    const confirm = vi.spyOn(api,"confirmInstall").mockResolvedValue({ status:"installed", app:{ id:"dev.mini.terminal" } } as never);
    await act(() => render(h(Done,{ ...ctx(), picked:["dev.mini.terminal"] }),root));
    await settle(60);
    expect(text()).toContain("Review permissions");
    const allow = need<HTMLInputElement>('[role="dialog"] input[type="checkbox"]');
    const submit = needButton("Install and allow");
    expect(allow.checked).toBe(true);
    await act(() => {
      if (outcome === "Not now") needButton("Not now").click();
      else allow.click();
      submit.click();
      if (outcome === "latest choice") submit.click();
    });
    await settle();
    if (outcome === "Not now") expect(confirm).not.toHaveBeenCalled();
    else expect(confirm).toHaveBeenCalledExactlyOnceWith("r1",[]);
  });

  it("offers a read-only app-list retry after confirmed setup when its refresh fails", async () => {
    const m = mockHost({ review:true });
    const confirmed = vi.spyOn(api,"confirmInstall").mockResolvedValue({ status:"installed",app:{ id:"dev.mini.terminal" } } as never);
    let refuse = false, reads = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/api/v1/apps?")) {
        reads++;
        if (refuse) return new Response(JSON.stringify({ message:"Fixture refresh unavailable" }),{ status:503 });
      }
      return new Response("[]",{ headers:{ "Content-Type":"application/json" } });
    }));
    await act(() => render(h(Done,{ ...ctx(),picked:["dev.mini.terminal"] }),root));
    await settle(60);
    refuse = true;
    await click(button("Install and allow"));
    await settle();
    expect(need('[data-app="dev.mini.terminal"]').getAttribute("data-state")).toBe("installed");
    expect(text()).toContain("Could not refresh the app list");
    expect(confirmed).toHaveBeenCalledTimes(1);
    const before = reads;
    refuse = false;
    const retry = needButton("Retry app list");
    await act(() => { retry.click(); retry.click(); });
    await settle();
    expect(reads).toBe(before+1);
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(m.install).toHaveBeenCalledTimes(1);
    expect(text()).not.toContain("Could not refresh the app list");
  });

  it("hides the recovery pill once the key is saved", async () => {
    mockHost({ dp: dp({ recovery: { acknowledged: true } }) });
    await act(() => { render(h(Done, { ...ctx(), picked: [] }), root); });
    await settle();
    expect(document.querySelector("[data-recovery]")).toBeNull();
  });
});

describe("Model step: zero-config", () => {
  it("lists what it found: a local runtime to connect, and an environment key already usable", async () => {
    const m = mockHost({ detected: withEnvKey });
    const c = ctx();
    await act(() => { render(h(ModelStep, c), root); });
    await settle();
    expect(text()).toContain("Ollama · 3 models on this computer");
    expect(text()).toContain("Read from $ANTHROPIC_API_KEY each time. Nothing is stored.");
    expect(document.querySelector('[data-detect="rt:lmstudio"]')).toBeNull(); // not running
    expect(document.querySelector('[data-detect="env:OPENAI_API_KEY"]')).toBeNull(); // not present
    expect(document.querySelector('[data-detect="env:ANTHROPIC_API_KEY"] button')).toBeNull(); // nothing to connect
    expect(document.querySelector('[data-detect="env:ANTHROPIC_API_KEY"]')?.textContent).toContain("Ready");
    expect(must(document.querySelector('[role="status"][aria-live="polite"]')).textContent).toContain("Found Ollama and Anthropic, ready to use.");
    expect(m.auto).not.toHaveBeenCalled();
    await click(document.querySelector('[data-detect="rt:ollama"] button'));
    await settle();
    expect(m.auto).toHaveBeenCalledTimes(1);
    expect(m.auto).toHaveBeenCalledWith({ kind: "ollama" });
    expect(must(document.querySelector('[data-detect="rt:ollama"]')).textContent).toContain("Connected");
    expect(text()).not.toContain("The key is in the vault");
    expect(text()).toMatch(/Browser, Notes, Files, Editor, Terminal, Recipes, Vault and Board work right away/);
    auditAria();
  });

  it("says nothing was found when the host is too old to look", async () => {
    mockHost({ discovery: { runtimes: [] } });
    await act(() => { render(h(ModelStep, ctx()), root); });
    await settle();
    expect(text()).toContain("Nothing found on this computer");
    expect(button("Do it later")).toBeTruthy();
  });

  it("puts the keyboard on the step, not on a choice in a closed More options", async () => {
    mockHost({ detected: withEnvKey });
    localStorage.setItem("mini.onboarding.progress", JSON.stringify({ v: 1, start: "me", step: "model" }));
    // As a browser has it: nothing in a closed disclosure takes focus.
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, o?: FocusOptions) { if (!this.closest("details:not([open])")) focus.call(this, o); });
    await act(() => { render(h(OnboardingPage, ctx() as never), root); });
    await settle();
    expect(document.activeElement).toBe(document.querySelector(".onb-step"));
  });

  it("Continue connects a key that was pasted, and goes nowhere while it is not taken", async () => {
    mockHost({ discovery: { runtimes: [] } });
    const add = vi.spyOn(api, "addProvider").mockRejectedValueOnce(new Error("Mini could not save it.")).mockResolvedValue({ id: "p1" } as never);
    vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
    vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    const c = ctx();
    await act(() => { render(h(ModelStep, c), root); });
    await settle();
    await click(document.querySelector('[data-kind="anthropic"] button'));
    const key = must(document.querySelector<HTMLInputElement>('[data-kind="anthropic"] input[type="password"]'));
    act(() => { key.value = "sk-ant-pasted"; key.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(button("Continue")); await settle();
    expect(c.next).not.toHaveBeenCalled();
    expect(must(document.querySelector<HTMLInputElement>('[data-kind="anthropic"] input[type="password"]')).value).toBe("sk-ant-pasted"); // kept, to try again
    await click(button("Continue")); await settle();
    expect(add).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "anthropic", apiKey: "sk-ant-pasted" }));
    expect(c.next).toHaveBeenCalledTimes(1);
  });
});

describe("Team portal: 1-click launcher", () => {
  const field = (label: string) => {
    const id = [...root.querySelectorAll("label")].find((el) => el.textContent === label)?.htmlFor;
    const input = id && document.getElementById(id);
    if (!(input instanceof HTMLInputElement)) throw new Error(`Missing field: ${label}`);
    return input;
  };
  const fill = async (label: string, value: string) => {
    await act(() => {
      const input = field(label);
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const openPortalSetup = async () => {
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn() }), root); });
    await click(root.querySelector('[data-path="portal"] [role="radio"]'));
    await click(root.querySelector('[data-onb-continue="portal"]'));
    await click(button("Continue"));
    await settle();
  };

  it("starts a new portal and submits its setup code with the first operator account", async () => {
    mockHost();
    vi.spyOn(api, "localPortal").mockResolvedValue({ running: false, dataDir: "" });
    const start = vi.spyOn(api, "localPortalStart").mockResolvedValue({ running: true, listenUrl: "http://127.0.0.1:7444", dataDir: "", setupCode: "ABCD-1234" });
    const register = vi.spyOn(api, "connectAccount").mockResolvedValue({ id: "operator" });
    await openPortalSetup();
    await fill("Listen address", "0.0.0.0:7444");
    expect(button("Start local portal")?.disabled).toBe(true);
    await fill("Listen address", "127.0.0.1:7444");
    await click(button("Start local portal"));
    await settle();
    expect(start).toHaveBeenCalledWith({ listen: "127.0.0.1:7444", seedDemo: false });
    expect(field("Setup code (optional)").value).toBe("ABCD-1234");
    expect(localStorage.getItem(PROGRESS_KEY)).not.toContain("ABCD-1234");
    await fill("Your name", "Sam");
    await fill("Email", "sam@example.test");
    await fill("Choose a password", "test-password");
    await click(button("Create account"));
    expect(register).toHaveBeenCalledWith({ portalUrl: "http://127.0.0.1:7444", email: "sam@example.test", name: "Sam", password: "test-password", register: true, setupCode: "ABCD-1234" }, expect.anything());
    auditAria();
  });

  it("starts a demo portal and signs in as its seeded operator", async () => {
    mockHost();
    vi.spyOn(api, "localPortal").mockResolvedValue({ running: false, dataDir: "" });
    const start = vi.spyOn(api, "localPortalStart").mockResolvedValue({
      running: true, listenUrl: "http://127.0.0.1:7444", dataDir: "",
      demoAccounts: [{ email: "admin@acme.test", role: "operator", password: "demo-pw-1" }, { email: "priya@acme.test", role: "admin", password: "x" }],
    });
    const register = vi.spyOn(api, "connectAccount").mockResolvedValue({ id: "operator" });
    await openPortalSetup();
    await click(button("Try with demo data"));
    await settle();
    expect(start).toHaveBeenCalledWith({ listen: "127.0.0.1:7420", seedDemo: true });
    expect(field("Email").value).toBe("admin@acme.test");
    expect(field("Password").value).toBe("demo-pw-1");
    expect(localStorage.getItem(PROGRESS_KEY) ?? "").not.toContain("demo-pw-1");
    await click(lastButton("Sign in"));
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ portalUrl: "http://127.0.0.1:7444", email: "admin@acme.test", password: "demo-pw-1" }), expect.anything());
  });

  it("keeps the seeded password when the person goes Back and connects to the running portal", async () => {
    mockHost();
    const local = vi.spyOn(api, "localPortal").mockResolvedValue({ running: false, dataDir: "" });
    vi.spyOn(api, "localPortalStart").mockResolvedValue({
      running: true, listenUrl: "http://127.0.0.1:7444", dataDir: "",
      demoAccounts: [{ email: "admin@acme.test", role: "operator", password: "demo-pw-1" }],
    });
    await openPortalSetup();
    await click(button("Try with demo data"));
    await settle();
    expect(field("Password").value).toBe("demo-pw-1");
    local.mockResolvedValue({ running: true, dataDir: "", listenUrl: "http://127.0.0.1:7444" });
    await click(button("Back"));
    await settle();
    expect(button("Try with demo data")).toBeUndefined();
    await click(button("Connect to portal"));
    await settle();
    expect(field("Email").value).toBe("admin@acme.test");
    expect(field("Password").value).toBe("demo-pw-1");
  });

  it("says plainly when the demo operator already existed and no password is shown", async () => {
    vi.spyOn(api, "localPortal").mockResolvedValue({ running: false, dataDir: "" });
    vi.spyOn(api, "localPortalStart").mockResolvedValue({
      running: true, listenUrl: "http://127.0.0.1:7444", dataDir: "",
      demoAccounts: [{ email: "admin@acme.test", role: "operator", password: null }],
    } as never);
    const c = ctx();
    const onConnect = vi.fn();
    await act(() => { render(h(PortalHelp, { ...c, onConnect } as never), root); });
    await settle();
    await click(button("Try with demo data"));
    await settle();
    expect(c.toast).toHaveBeenCalledWith(expect.stringMatching(/admin@acme\.test already exists.*not shown again/));
    expect(onConnect).toHaveBeenCalledWith("http://127.0.0.1:7444", undefined, { email: "admin@acme.test", password: undefined });
  });

  it("offers no demo start once a portal is already running", async () => {
    mockHost();
    vi.spyOn(api, "localPortal").mockResolvedValue({ running: true, dataDir: "", listenUrl: "http://127.0.0.1:7444" });
    await openPortalSetup();
    expect(button("Try with demo data")).toBeUndefined();
  });

  const lastButton = (label: string) => [...document.querySelectorAll("button")].filter((b) => b.textContent === label).pop();

  it("keeps the password after a failed sign-in, words a portal 401 as wrong credentials, and a retry goes through", async () => {
    mockHost();
    vi.spyOn(api, "localPortal").mockResolvedValue({ running: true, dataDir: "", listenUrl: "http://127.0.0.1:7444" });
    const connect = vi.spyOn(api, "connectAccount")
      .mockRejectedValueOnce(new HostError(401, { code: "unauthenticated", message: "bad credentials" }))
      .mockResolvedValue({ id: "a" });
    await openPortalSetup();
    await click(button("Connect to portal"));
    await fill("Portal address", "https://team.example.test");
    await fill("Email", "sam@example.test");
    await fill("Password", "hunter2-hunter2");
    await click(lastButton("Sign in"));
    await settle();
    expect(text()).toContain("email or password is wrong");
    expect(text()).not.toContain("lost its connection");
    expect(field("Password").value).toBe("hunter2-hunter2");
    await click(lastButton("Sign in"));
    expect(connect).toHaveBeenCalledTimes(2);
    expect(text()).not.toContain("email or password is wrong");
  });

  it("shows Cancel while the portal is checked and keeps the form when it is used", async () => {
    mockHost();
    vi.spyOn(api, "localPortal").mockResolvedValue({ running: true, dataDir: "", listenUrl: "http://127.0.0.1:7444" });
    vi.spyOn(api, "connectAccount").mockImplementation(() => new Promise(() => {}));
    await openPortalSetup();
    await click(button("Connect to portal"));
    await fill("Portal address", "https://team.example.test");
    await fill("Email", "sam@example.test");
    await fill("Password", "hunter2-hunter2");
    await click(lastButton("Sign in"));
    expect(text()).toContain("Checking the portal");
    await click(button("Cancel"));
    expect(text()).not.toContain("Checking the portal");
    expect(field("Password").value).toBe("hunter2-hunter2");
  });

  it("keeps the local operator code out of a different portal and the server handoff", async () => {
    mockHost();
    vi.spyOn(api, "localPortal").mockResolvedValue({ running: true, dataDir: "", listenUrl: "http://127.0.0.1:7444", setupCode: "LOCAL-CODE" });
    const start = vi.spyOn(api, "localPortalStart");
    await openPortalSetup();
    await click(button("Connect to portal"));
    await fill("Portal address", "https://team.example.test");
    expect(field("Setup code (optional)").value).toBe("");
    await click(button("Back"));
    await click(button("Team server"));
    expect(text()).toContain("mini portal --data ~/mini-portal --listen 127.0.0.1:7420");
    expect(text()).not.toContain("LOCAL-CODE");
    await click(button("Enter portal address"));
    expect(field("Portal address").value).toBe("");
    await click(button("Create an account"));
    expect(field("Setup code (optional)").value).toBe("");
    expect(text()).toContain("printed in the terminal where the portal started");
    const register = vi.spyOn(api, "connectAccount");
    await fill("Portal address", "http://team.example.test");
    await fill("Your name", "Sam");
    await fill("Email", "sam@example.test");
    await fill("Choose a password", "test-password");
    await fill("Setup code (optional)", "SERVER-CODE");
    await click(button("Create account"));
    expect(text()).toContain("Use your portal’s HTTPS address");
    expect(register).not.toHaveBeenCalled();
    await click(button("Back"));
    expect(button("Team server")?.getAttribute("aria-checked")).toBe("true");
    expect(start).not.toHaveBeenCalled();
  });

  it("shows why a start failed", async () => {
    vi.spyOn(api, "localPortal").mockRejectedValue(new Error("404"));
    vi.spyOn(api, "localPortalStart").mockResolvedValue({ running: false, dataDir: "", lastError: "address in use" });
    const onConnect = vi.fn();
    await act(() => { render(h(PortalHelp, { ...ctx({ start: "portal" }), onConnect }), root); });
    await settle();
    await click(button("Start local portal"));
    await settle();
    expect(onConnect).not.toHaveBeenCalled();
    expect(text()).toContain("address in use");
  });
});

describe("Relay after setup", () => {
  it("finishes onboarding and opens Relay setup without starting a tunnel", async () => {
    mockHost();
    const start = vi.spyOn(api, "startRelay");
    const c = ctx();
    localStorage.setItem(PROGRESS_KEY, JSON.stringify({ v: 1, start: "me", step: "done" }));
    await act(() => { render(h(Done, { ...c, picked: [] }), root); });
    await settle();
    await click(button("Set up remote access"));
    expect(c.navigate).toHaveBeenCalledWith("relay");
    expect(start).not.toHaveBeenCalled();
    expect(localStorage.getItem(PROGRESS_KEY)).toBeNull();
  });

  it("offers the Library on the last screen when no app is installed, beside Just look around", async () => {
    mockHost();
    const c = ctx();
    localStorage.setItem(PROGRESS_KEY, JSON.stringify({ v: 1, start: "me", step: "done" }));
    await act(() => { render(h(Done, { ...c, picked: [] }), root); });
    await settle();
    expect(text()).toContain("No apps yet. Add some from the Library.");
    const library = button("Open Library");
    expect(library?.className).not.toContain("primary");
    expect(document.querySelectorAll("button.primary")).toHaveLength(0);
    expect(button("Just look around")).toBeTruthy();
    await click(library);
    expect(c.navigate).toHaveBeenCalledWith("library");
    expect(localStorage.getItem(PROGRESS_KEY)).toBeNull();
    auditAria();
  });

  it("leaves the Library button out once an app is installed: Just look around opens it", async () => {
    mockHost();
    const before = appsSignal.value;
    appsSignal.value = [{ id: "dev.mini.dashboard", enabled: true, manifest: { name: "Dashboard" } }] as never;
    try {
      await act(() => { render(h(Done, { ...ctx(), picked: [] }), root); });
      await settle();
      expect(button("Just look around")).toBeTruthy();
      expect(button("Open Library")).toBeUndefined();
    } finally { appsSignal.value = before; }
  });
});

describe("client: onboarding host calls", () => {
  const bodies: unknown[] = [];
  const stubFetch = (status: number, json: unknown) => vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => {
    bodies.push(init?.body ? JSON.parse(init.body as string) : undefined);
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  }));
  beforeEach(() => { bodies.length = 0; });

  it("sends trustFirstParty next to the scope, not inside it", async () => {
    stubFetch(200, { status: "installed", app: { id: "dev.mini.notes" } });
    await api.install({ kind: "catalog", packageId: "dev.mini.notes" }, { kind: "user", trustFirstParty: true });
    expect(bodies[0]).toEqual({ source: { kind: "catalog", packageId: "dev.mini.notes" }, scope: { kind: "user" }, trustFirstParty: true });
    await api.install({ kind: "catalog" }, { kind: "user" });
    expect(bodies[1]).toEqual({ source: { kind: "catalog" }, scope: { kind: "user" } });
  });

  it("finds nothing (and does not throw) on an older host or no host", async () => {
    stubFetch(404, { error: { code: "not_found", message: "no route" } });
    await expect(api.discoverProviders()).resolves.toEqual({ runtimes: [] });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("network down"); }));
    await expect(api.discoverProviders()).resolves.toEqual({ runtimes: [] });
  });

  it("keeps only well-formed discovery rows", () => {
    expect(normalizeDiscovery({ runtimes: [{ kind: "ollama", reachable: true, models: ["a", 3] }, { label: "x" }], envKeys: [{ envVar: "A", present: true }, null] })).toEqual({
      runtimes: [{ kind: "ollama", label: "ollama", baseUrl: "", reachable: true, models: ["a"] }],
    });
    expect(normalizeDiscovery(null)).toEqual({ runtimes: [] });
  });

  it("posts auto-connect and the local portal calls to their routes", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => { urls.push(`${init?.method} ${u.replace(/^.*\/api\/v1/, "")}`); bodies.push(init?.body ? JSON.parse(init.body as string) : undefined); return new Response("{}", { status: 200 }); }));
    await api.autoConnectProvider({ kind: "ollama" });
    await api.localPortal();
    await api.localPortalStart({ listen: "127.0.0.1:7420", seedDemo: true });
    await api.localPortalStop();
    expect(urls).toEqual(["POST /models/providers/auto-connect", "GET /portal/local", "POST /portal/local/start", "POST /portal/local/stop"]);
    expect(bodies[0]).toEqual({ kind: "ollama" });
    expect(bodies[2]).toEqual({ listen: "127.0.0.1:7420", seedDemo: true });
  });
});

describe("Portal status before a setup choice", () => {
  const unknown = "Couldn’t check whether a local portal is already running.";
  const fixture = async () => {
    const c = ctx({ start: "portal" });
    const onConnect = vi.fn();
    const start = vi.spyOn(api, "localPortalStart");
    const stop = vi.spyOn(api, "localPortalStop");
    const connect = vi.spyOn(api, "connectAccount");
    await act(() => { render(h(PortalHelp, { ...c, onConnect }), root); });
    return () => {
      expect(start).not.toHaveBeenCalled();
      expect(stop).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
      expect(onConnect).not.toHaveBeenCalled();
    };
  };

  it("announces an unanswered local read without presuming it is stopped", async () => {
    const read = vi.spyOn(api, "localPortal")
      .mockRejectedValueOnce(new Error("Private fixture diagnostics"))
      .mockResolvedValue({ running: true, listenUrl: "http://127.0.0.1:7444", dataDir: "" });
    const noActions = await fixture();
    await vi.waitFor(() => expect(text()).not.toContain("Checking for a running portal…"));
    const currentStatus = () => [...root.querySelectorAll('[role="status"]')].map(n => n.textContent?.trim());
    expect(currentStatus()).toContain(unknown);
    expect(text()).not.toContain("Private fixture diagnostics");
    expect(needButton("Start local portal").disabled).toBe(false);
    expect(needButton("Try with demo data").disabled).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);

    await click(needButton("Team server"));
    expect(text()).not.toContain(unknown);
    expect(needButton("Enter portal address").disabled).toBe(false);
    await click(needButton("This computer"));
    expect(currentStatus()).toContain(unknown);
    expect(read).toHaveBeenCalledTimes(1);

    // The already-existing read retry on focus resolves the uncertainty without taking a setup action.
    await act(() => { window.dispatchEvent(new Event("focus")); });
    await vi.waitFor(() => expect(button("Connect to portal")).toBeTruthy());
    expect(currentStatus()).not.toContain(unknown);
    expect(button("Try with demo data")).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(2);
    noActions();
  });

  it.each([false, true])("does not imply uncertainty after the host confirms running is %s", async running => {
    const read = vi.spyOn(api, "localPortal").mockResolvedValue({ running, dataDir: "", ...(running ? { listenUrl: "http://127.0.0.1:7444" } : {}) });
    const noActions = await fixture();
    await vi.waitFor(() => expect(text()).not.toContain("Checking for a running portal…"));
    expect(text()).not.toContain(unknown);
    expect(needButton(running ? "Connect to portal" : "Start local portal").disabled).toBe(false);
    expect(Boolean(button("Try with demo data"))).toBe(!running);
    expect(read).toHaveBeenCalledTimes(1);
    noActions();
  });
});
