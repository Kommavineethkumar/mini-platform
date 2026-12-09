// @vitest-environment happy-dom
// The palette lists the shell's own app actions on its first render (from the app rows the shell holds) and replaces them
// with the host's full `GET /actions` list (descriptions, input schemas) when it arrives. `runUiInvoke` finds an action's
// app in those same rows and asks the host only for an action they do not carry (an MCP tool).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ShellApp } from "../api/client";

const slimApp = (id: string, name: string, actions: string[]) => ({
  id, enabled: true, name, scope: { kind: "user" }, version: "1.0.0",
  manifest: {
    id, name, entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [],
    actions: actions.map((a) => ({ id: a, title: `Title ${a}`, sideEffect: "none", handler: "worker" })),
  },
  manifestView: "slim",
}) as unknown as ShellApp;
const APPS = [slimApp("dev.mini.files", "Files", ["dev.mini.files.open"]), slimApp("dev.mini.notes", "Notes", ["dev.mini.notes.add"])];
const HOST_ACTIONS = [
  ...APPS.flatMap((a) => a.manifest.actions.map((d) => ({ ...d, description: "full", appId: a.id, appName: a.manifest.name }))),
  { id: "mcp.tool.search", title: "Search", description: "mcp", sideEffect: "none", handler: "worker", appId: "mcp", appName: "MCP" },
];

// Compile the store and the palette once before the tests: each test imports them afresh (modules reset after each), and
// the first compile of the palette's graph can take longer than a test's time limit on a busy machine.
beforeAll(async () => { await import("../state/store"); await import("./Palette"); }, 60_000);

let root: HTMLElement | undefined;
afterEach(() => {
  const mounted = root;
  if (mounted) { act(() => render(null, mounted)); mounted.remove(); root = undefined; }
  vi.unstubAllGlobals();
  vi.resetModules();
});

function stubHost() {
  const actionRequests: string[] = [];
  const results: string[] = [];
  vi.stubGlobal("fetch", vi.fn((url: string, init?: { body?: string }) => {
    const u = String(url);
    if (u.includes("/api/v1/actions?") || u.endsWith("/api/v1/actions")) {
      actionRequests.push(u);
      return Promise.resolve(new Response(JSON.stringify(HOST_ACTIONS), { status: 200 }));
    }
    if (u.includes("/actions/ui-result")) { results.push(String(init?.body ?? "")); return Promise.resolve(new Response("{}", { status: 200 })); }
    return new Promise(() => {});
  }));
  vi.stubGlobal("__MINI__", { token: "msh_test", hostUrl: "http://127.0.0.1:7410", windowId: "main" });
  return { actionRequests, results };
}
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); }); };

describe("palette app actions", () => {
  it("lists app actions on the first render; mount + 10 catalog changes + 10 app-count changes request /actions", async () => {
    const { actionRequests } = stubHost();
    const store = await import("../state/store");
    const { Palette } = await import("./Palette");
    store.apps.value = APPS;
    const host = document.createElement("div");
    root = host;
    document.body.appendChild(host);
    act(() => render(h(Palette, {}), host));
    const firstRender = host.textContent ?? "";
    console.log(`PALETTE_FIRST_RENDER_HAS_APP_ACTIONS=${firstRender.includes("Title dev.mini.files.open") && firstRender.includes("Title dev.mini.notes.add")}`);
    expect(firstRender).toContain("Title dev.mini.files.open");
    expect(firstRender).toContain("Title dev.mini.notes.add");
    await settle();
    for (let i = 0; i < 10; i++) { act(() => { store.catalogVersion.value++; }); await settle(); }
    for (let i = 0; i < 10; i++) { act(() => { store.apps.value = [...store.apps.value, slimApp(`dev.mini.x${i}`, "X", [])]; }); await settle(); }
    console.log(`PALETTE_ACTIONS_REQUESTS=${actionRequests.length}`);
    expect(actionRequests).toHaveLength(11);
    expect(host.textContent).toContain("Title dev.mini.files.open");
  });

  it("refetches when an installed app adds actions (each of ten installs), so its forms get the full schema", async () => {
    const { actionRequests } = stubHost();
    const store = await import("../state/store");
    const { Palette } = await import("./Palette");
    store.apps.value = APPS;
    const host = document.createElement("div");
    root = host;
    document.body.appendChild(host);
    act(() => render(h(Palette, {}), host));
    await settle();
    for (let i = 0; i < 10; i++) { act(() => { store.apps.value = [...store.apps.value, slimApp(`dev.mini.y${i}`, "Y", [`dev.mini.y${i}.go`])]; }); await settle(); }
    console.log(`PALETTE_ACTIONS_REQUESTS_INSTALLS=${actionRequests.length}`);
    expect(actionRequests).toHaveLength(11);
  });
});

describe("palette: an action picked before the full list arrives", () => {
  const SCHEMA = { type: "object", required: ["text"], properties: { text: { type: "string", title: "Text" } } };
  const FORMS = slimApp("dev.mini.forms", "Forms", ["dev.mini.forms.needs", "dev.mini.forms.plain"]);
  (FORMS.manifest.actions[0] as { input?: unknown }).input = { required: ["text"] };
  const FULL = [
    { id: "dev.mini.forms.needs", title: "Title dev.mini.forms.needs", description: "d", sideEffect: "none", handler: "worker", appId: "dev.mini.forms", appName: "Forms", input: SCHEMA },
    { id: "dev.mini.forms.plain", title: "Title dev.mini.forms.plain", description: "d", sideEffect: "none", handler: "worker", appId: "dev.mini.forms", appName: "Forms" },
  ];
  async function mountGap(seed: string, full = FULL) {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const requests: string[] = [];
    const invokes: string[] = [];
    vi.stubGlobal("fetch", vi.fn((url: string, init?: { body?: string }) => {
      const u = String(url);
      if (u.includes("/api/v1/actions/invoke")) { invokes.push(String(init?.body ?? "")); return Promise.resolve(new Response(JSON.stringify({ status: "ok", output: {} }), { status: 200 })); }
      if (u.includes("/api/v1/actions?") || u.endsWith("/api/v1/actions")) {
        requests.push(u);
        return gate.then(() => new Response(JSON.stringify(full), { status: 200 }));
      }
      return new Promise(() => {});
    }));
    vi.stubGlobal("__MINI__", { token: "msh_test", hostUrl: "http://127.0.0.1:7410", windowId: "main" });
    const store = await import("../state/store");
    const { Palette } = await import("./Palette");
    store.apps.value = [FORMS];
    store.paletteSeed.value = seed;
    const host = document.createElement("div");
    root = host;
    document.body.appendChild(host);
    act(() => render(h(Palette, {}), host));
    const field = host.querySelector("input") as HTMLInputElement;
    const enter = () => act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    return { host, requests, invokes, release, enter };
  }

  it("waits for the full list: nothing runs early, the form then shows the full fields, no extra request", async () => {
    const { host, requests, invokes, release, enter } = await mountGap("dev.mini.forms.needs");
    await settle();
    expect(host.textContent).toContain("Title dev.mini.forms.needs");
    expect(host.querySelectorAll("input")).toHaveLength(1);
    enter();
    await settle();
    expect(invokes).toEqual([]);
    release();
    await settle();
    expect(invokes).toEqual([]); // the required field is empty: the form is shown, not run
    expect(host.querySelectorAll("input").length).toBeGreaterThan(1);
    expect(requests).toHaveLength(1);
  });

  it("runs an action that takes no input right after the full list resolves", async () => {
    const { requests, invokes, release, enter } = await mountGap("dev.mini.forms.plain");
    await settle();
    enter();
    await settle();
    expect(invokes).toEqual([]);
    release();
    await settle();
    expect(invokes).toHaveLength(1);
    expect(invokes[0]).toContain("dev.mini.forms.plain");
    expect(requests).toHaveLength(1);
  });

  it("says no app provides an action the full list lacks", async () => {
    const { invokes, release, enter } = await mountGap("dev.mini.forms.plain", FULL.slice(0, 1));
    await settle();
    enter();
    release();
    await settle();
    expect(invokes).toEqual([]);
    const store = await import("../state/store");
    expect(JSON.stringify(store.toasts?.value ?? "")).toContain("No app provides that action.");
  });

  it("runs straight away, with no request, once the full list has arrived", async () => {
    const { requests, invokes, release, enter } = await mountGap("dev.mini.forms.plain");
    release();
    await settle();
    enter();
    await settle();
    expect(invokes).toHaveLength(1);
    expect(requests).toHaveLength(1);
  });
});

describe("runUiInvoke appId resolution", () => {
  async function run(action: string) {
    const { actionRequests, results } = stubHost();
    const store = await import("../state/store");
    store.apps.value = APPS;
    const { runUiInvoke } = await import("./uiInvoke");
    void runUiInvoke({ invocation: "i1", action } as never);
    await settle();
    return { actionRequests, results };
  }
  it("resolves an app action from the shell's rows without GET /actions", async () => {
    const { actionRequests, results } = await run("dev.mini.notes.add");
    expect(actionRequests).toEqual([]);
    expect(results.join()).not.toContain("No app provides");
  });
  it("falls back to GET /actions for an action no app row carries (an MCP tool)", async () => {
    const { actionRequests, results } = await run("mcp.tool.search");
    expect(actionRequests).toHaveLength(1);
    expect(results.join()).not.toContain("No app provides");
  });
  it("still reports an action nothing provides", async () => {
    const { actionRequests, results } = await run("nope.nothing");
    expect(actionRequests).toHaveLength(1);
    expect(results.join()).toContain("No app provides");
  });
});
