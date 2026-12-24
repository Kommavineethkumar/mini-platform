import { expect, it } from "vitest";
import type { InstalledApp } from "@mini/types";
import { BUILTIN_ACTIONS, validateAction, type LassoAction } from "../../state/lassoActions";
import { actionsOf, appOfAction, type ActionRow, defaultRun, handlersFor, inputHint, parsePatterns, previewLine, runSummary, scopeSummary, withScope } from "./lassoModel";

const app = (over: Record<string, unknown>) => ({ enabled: true, ...over }) as unknown as InstalledApp;
const notes = app({ id: "mini.notes", manifest: { name: "Notes", intents: [{ intent: "create.note", title: "Save", action: "notes.create.v1" }, { intent: "share.url", title: "Open", view: "main" }], actions: [{ id: "notes.create.v1", title: "Create", handler: "worker", input: { properties: { text: {}, title: {} }, required: ["text"] } }, { id: "notes.ui.v1", title: "Ui", handler: "ui" }] } });
// `GET /actions` for `notes`: its actions with the app id (a turned-off app lists none).
const listed: ActionRow[] = (notes.manifest.actions ?? []).map((a) => ({ ...a, appId: "mini.notes" }));
const off = app({ id: "x.off", enabled: false, manifest: { name: "Off", intents: [{ intent: "create.note", title: "Save", action: "x.v1" }] } });
const act = (over: Partial<LassoAction> = {}): LassoAction => ({ id: "custom-1", label: "Mine", icon: "wand", enabled: true, on: "text", run: { kind: "copy" }, ...over });

it("sums up what a shortcut does in one line", () => {
  expect(runSummary(act({ run: { kind: "prompt", template: "{text}" } }))).toBe("Asks the Agent about the selected text");
  expect(runSummary(act({ run: { kind: "url", template: "https://a.b/{text}" } }))).toBe("Opens a.b with the selected text");
  expect(runSummary(act({ run: { kind: "intent", intent: "create.note" } }))).toBe("Makes a note from the selection");
  expect(runSummary(act({ run: { kind: "action", action: "agent.ask.v1", input: "{}" } }))).toBe("Runs agent.ask.v1");
});

it("names the scope, or nothing when it shows everywhere", () => {
  expect(scopeSummary(act())).toBe("");
  expect(scopeSummary(act({ scope: { urls: ["github.com"] } }))).toBe("Only on github.com");
  expect(scopeSummary(act({ scope: { apps: ["a"], urls: ["b.com"] } }), (id) => id.toUpperCase())).toBe("Only in A or on b.com");
});

it("reads patterns one per line or comma separated, and stores no scope for an empty one", () => {
  expect(parsePatterns("github.com\n https://docs.example.com/* ,\n\n")).toEqual(["github.com", "https://docs.example.com/*"]);
  expect(withScope(act({ scope: { apps: ["a"] } }), [], [])).not.toHaveProperty("scope");
  expect(withScope(act(), ["a"], []).scope).toEqual({ apps: ["a"] });
});

it("starts every kind from a run the model accepts, apart from the fields the person must fill", () => {
  for (const k of ["prompt", "copy", "url", "intent"] as const) expect(validateAction(act({ run: defaultRun(k) }))).toBeNull();
  expect(validateAction(act({ run: defaultRun("action") }))).not.toBeNull(); // no action chosen yet
});

it("previews a template with a sample selection, encoding a link", () => {
  expect(previewLine({ kind: "url", template: "https://x.y/?q={text}" })).toBe("https://x.y/?q=a%20sample%20sentence");
  expect(previewLine({ kind: "copy" })).toBeNull();
});

it("lists handlers and actions from the installed apps the way the host names them", () => {
  expect(handlersFor([notes, off], "create.note")).toEqual([{ id: "mini.notes/notes.create.v1", label: "Notes · Save" }]);
  expect(handlersFor([notes], "share.url")[0]?.id).toBe("mini.notes/view:main");
  expect(actionsOf(listed, "mini.notes").map((a) => a.id)).toEqual(["notes.create.v1"]); // a view-answered action is left out
  expect(actionsOf(listed, undefined)).toEqual([]);
  expect(appOfAction([notes], listed, "notes.create.v1")?.id).toBe("mini.notes");
  expect(appOfAction([notes], listed, "notes.ui.v1")?.id).toBe("mini.notes"); // owner of any of its actions
  expect(inputHint(actionsOf(listed, "mini.notes")[0]?.input)).toBe("text (required), title");
  expect(inputHint(undefined)).toBeNull();
});

it("finds owners only among the apps it is given (an MCP action or a turned-off app's is no one's)", () => {
  const rows: ActionRow[] = [...listed, { appId: "mcp.github", id: "github.issue", title: "Issue", handler: "worker", input: {} }];
  expect(appOfAction([notes], rows, "github.issue")).toBeUndefined();
  expect(actionsOf(rows, "x.off")).toEqual([]);
});

it("the built-ins all summarise", () => {
  for (const b of BUILTIN_ACTIONS) expect(runSummary(b)).not.toBe("");
  const says = (id: string) => { const a = BUILTIN_ACTIONS.find((b) => b.id === id); return a ? runSummary(a, () => "Notes") : undefined; };
  expect(says("search")).toBe("Opens duckduckgo.com with the selected text");
  expect(says("save-note")).toBe("Sends the selected text to Notes");
  // It says when it shows, since it is not there for most selections.
  expect(says("add-person")).toBe("Opens People's Add form with the selected text. Shows when the text has an email address or a phone number, and People is on.");
});
