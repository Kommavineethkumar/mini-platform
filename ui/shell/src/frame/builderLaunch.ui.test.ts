// @vitest-environment happy-dom
// "Open visual Builder" in the palette asks first ("Open the Builder"), then opens the Builder app in a pane. The agent-prepared
// package review ("Prepared for you", "Open X.minipkg in the Builder?") is not here: nothing in the shell hands the Builder a package.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout } from "../state/store";
import { BUILDER_APP, builderLaunch, builderRequest, closeBuilder, closeBuilderLaunch, openBuilder } from "../state/builderHook";
import { PALETTE_COMMANDS, paletteCommands, runCommand } from "./commands";
import { BuilderDialog } from "./BuilderDialog";

const app = (id: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name: "Builder", category: "developer", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Builder", slots: ["pane"] }] } }) as never;
let root: HTMLElement | undefined;
const command = () => paletteCommands().find((c) => c.name === "openBuilder")!;
const press = async (label: string) => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === label) as HTMLElement;
  await act(async () => { b.click(); });
};
const show = async () => { root = document.createElement("div"); document.body.append(root); await act(async () => { render(h(BuilderDialog, {}), root!); }); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = []; layout.value = { mode: 1, items: [] }; closeBuilderLaunch();
});
afterEach(() => {
  if (root) { render(null, root); root.remove(); root = undefined; }
  apps.value = []; layout.value = { mode: 1, items: [] }; closeBuilderLaunch(); vi.unstubAllGlobals();
});

describe("Open visual Builder", () => {
  it("is a palette row, 'Make or change an app', only when the Builder app is installed and on", () => {
    expect(command().title).toBe("Open visual Builder");
    expect(command().sub).toBe("Make or change an app");
    expect(PALETTE_COMMANDS.filter((c) => c.name === "openBuilder")).toHaveLength(1);
    expect(command().available()).toBe(false);
    apps.value = [app(BUILDER_APP, false)];
    expect(command().available()).toBe(false);
    apps.value = [app(BUILDER_APP)];
    expect(command().available()).toBe(true);
    expect(command().keywords).toContain("builder");
  });

  it("choosing it asks first, and does not open anything yet", () => {
    apps.value = [app(BUILDER_APP)];
    expect(runCommand("openBuilder")).toBe(true);
    expect(builderLaunch.value).toBe(true);
    expect(layout.value.items.some((i) => i.appId === BUILDER_APP)).toBe(false);
  });

  it("does nothing when the Builder is not installed", () => {
    expect(runCommand("openBuilder")).toBe(true);
    expect(builderLaunch.value).toBe(false);
  });

  it("shows 'Open the Builder' with Cancel and Open; Cancel closes it and opens nothing", async () => {
    apps.value = [app(BUILDER_APP)];
    runCommand("openBuilder");
    await show();
    expect(document.body.textContent).toContain("Open the Builder");
    expect(document.body.textContent).toContain("Launch the Builder in a new pane.");
    expect(document.body.textContent).not.toContain("Prepared for you");
    expect([...document.querySelectorAll("button")].map((b) => b.textContent?.trim()).filter((t) => t === "Cancel" || t === "Open")).toEqual(["Cancel", "Open"]);
    await press("Cancel");
    expect(builderLaunch.value).toBe(false);
    expect(layout.value.items.some((i) => i.appId === BUILDER_APP)).toBe(false);
  });

  it("Open puts the Builder in a pane with a draft of its own (no widget prefill) and closes the dialog", async () => {
    apps.value = [app(BUILDER_APP)];
    runCommand("openBuilder");
    await show();
    await press("Open");
    expect(builderLaunch.value).toBe(false);
    const item = layout.value.items.find((i) => i.appId === BUILDER_APP);
    expect(item).toBeDefined();
    expect(item!.params).toEqual({ source: "palette" });
  });
});

describe("an app to build, when the Builder could not be opened", () => {
  const sentence = "A small app with a button for each of these: Search notes (Notes) and New event (Schedule)";
  afterEach(() => closeBuilder());
  it("shows the sentence to copy, and opens the Builder with it once the Builder is there", async () => {
    expect(openBuilder({ app: BUILDER_APP, appName: "Builder", sentence, from: "suggestion" })).toBe("dialog");
    await show();
    expect(document.querySelector("[data-testid='builder-sentence']")?.textContent).toContain(sentence);
    expect(document.querySelector("[data-testid='builder-prefill']")).toBeNull();
    expect([...document.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(expect.arrayContaining(["Copy sentence", "Find Builder in Library"]));
    apps.value = [app(BUILDER_APP)];
    await act(async () => {});
    await press("Open Builder");
    expect(builderRequest.value).toBeNull();
    expect(layout.value.items.find((i) => i.appId === BUILDER_APP)?.params).toEqual({ prefill: sentence, from: "suggestion", source: "suggestion" });
  });
});

describe("Builder guided maker commands in the command bar", () => {
  it.each([
    ["makeThemeInBuilder", "theme"],
    ["makeAddonInBuilder", "addon"],
    ["makeAgentSetupInBuilder", "agentsetup"],
  ] as const)("%s opens Builder directly on the %s maker when installed", (name, kind) => {
    const cmd = paletteCommands().find((c) => c.name === name)!;
    expect(cmd).toBeDefined();
    expect(cmd.available()).toBe(false);
    apps.value = [app(BUILDER_APP)];
    expect(cmd.available()).toBe(true);
    expect(runCommand(name)).toBe(true);
    const item = layout.value.items.find((i) => i.appId === BUILDER_APP);
    expect(item?.params).toEqual({ start: kind });
  });
});
