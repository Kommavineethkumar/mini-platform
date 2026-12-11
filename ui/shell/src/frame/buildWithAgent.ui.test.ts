// @vitest-environment happy-dom
// "Build an app with the Agent": opens the Agent on an unsent draft that installs and follows the mini-app skill.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout } from "../state/store";
import { AGENT_APP, AGENT_BUILD_DRAFT, BUILDER_APP, builderRequest, closeBuilder } from "../state/builderHook";
import { PALETTE_COMMANDS, paletteCommands, runCommand } from "./commands";
import { BuilderDialog } from "./BuilderDialog";

const app = (id: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name: "Builder", category: "developer", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Builder", slots: ["pane"] }] } }) as never;
let root: HTMLElement | undefined;
const command = () => {
  const c = paletteCommands().find((x) => x.name === "buildWithAgent");
  if (!c) throw new Error("buildWithAgent is not a palette command");
  return c;
};
const agentItems = () => layout.value.items.filter((i) => i.appId === AGENT_APP);

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); apps.value = []; layout.value = { mode: 1, items: [] }; });
afterEach(() => {
  if (root) { render(null, root); root.remove(); root = undefined; }
  closeBuilder(); apps.value = []; layout.value = { mode: 1, items: [] }; vi.unstubAllGlobals();
});

describe("Build an app with the Agent", () => {
  it("is one palette row, only when the Agent app is installed and on", () => {
    expect(PALETTE_COMMANDS.filter((c) => c.name === "buildWithAgent")).toHaveLength(1);
    expect(command().available()).toBe(false);
    apps.value = [app(AGENT_APP, false)];
    expect(command().available()).toBe(false);
    apps.value = [app(AGENT_APP)];
    expect(command().available()).toBe(true);
  });
  it("opens the Agent with the draft, unsent, that installs the skill", () => {
    apps.value = [app(AGENT_APP)];
    runCommand("buildWithAgent");
    const [item] = agentItems();
    expect(item).toBeDefined();
    expect(item?.params).toMatchObject({ prefill: AGENT_BUILD_DRAFT, source: "builder" });
    expect(item?.params).not.toHaveProperty("send");
    expect(AGENT_BUILD_DRAFT).toContain("mini skill install");
  });
  it("does nothing when the Agent is not there", () => {
    runCommand("buildWithAgent");
    expect(agentItems()).toHaveLength(0);
  });
  it("is a button in the app-to-build dialog only when the Agent is there, and it closes the dialog", async () => {
    apps.value = [app(BUILDER_APP)];
    builderRequest.value = { app: BUILDER_APP, appName: "Builder", sentence: "Search Notes", from: "suggestion" };
    const host = document.createElement("div"); document.body.append(host); root = host;
    const buttons = () => [...document.querySelectorAll("button")].map((b) => b.textContent?.trim());
    await act(async () => { render(h(BuilderDialog, {}), host); });
    expect(buttons()).not.toContain("Build with the Agent");
    apps.value = [app(BUILDER_APP), app(AGENT_APP)];
    await act(async () => { render(h(BuilderDialog, {}), host); });
    const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Build with the Agent");
    await act(async () => { b?.click(); });
    expect(agentItems()).toHaveLength(1);
    expect(builderRequest.value).toBeNull();
  });
});
