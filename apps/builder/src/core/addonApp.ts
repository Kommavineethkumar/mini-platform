// Pure generator, validator and live test runner for real Mini Add-ons (`kind: "plugin"`) built right in Builder.
// Supports both app menu extension points (`context-menu`, e.g. Editor `editor.command` or any installed app declaring
// `extensionPoints`) and Mini's command bar (`mini.shell` `palette.commands`). Every generated manifest matches
// `crates/mini-contract/src/kinds.rs`, `sdk/types/extensionPoints.ts` and `ui/shell/src/state/contributions.ts`.
import { extensionPointsOf } from "@mini/types/extensionPoints";
import { COMMAND_DESCRIPTION_MAX, COMMAND_TITLE_MAX, PALETTE_COMMANDS_MAX, PALETTE_COMMANDS_POINT, SHELL_HOST_ID } from "@mini/types/kinds";
import { faceOf, faceSvg, iconLayerFiles } from "./appIcon";
import { draftOf } from "./blueprints";
import { defaultReason } from "./capabilities";
import type { CapDraft, Draft } from "./types";

const MAX_NAME = 40;
const slug = (name: string): string => {
  const s = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return s || "my-app";
};
const isReserved = (id: string): boolean => {
  const s = id.trim().toLowerCase();
  return s === "dev.mini" || s.startsWith("dev.mini.");
};
const checkAddonName = (raw: string): { name: string; error?: string } => {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return { name, error: "Give it a name." };
  if (name.length > MAX_NAME) return { name, error: `Keep the name under ${MAX_NAME + 1} characters.` };
  return { name };
};
const suggestAddonId = (name: string, publisherId: string): string => {
  const pub = /^[a-z0-9-]{2,30}$/.test(publisherId) && !isReserved(publisherId) ? publisherId : "acme";
  return `com.${pub}.${slug(name).replace(/-/g, "")}`.slice(0, 100);
};

export type AddonSlot = "context-menu" | "palette.commands";
export type AddonCap = "storage.kv" | "notify";

export interface AddonTarget {
  /** Host app id, e.g. `dev.mini.editor` or `mini.shell`. */
  app: string;
  /** Human-readable host app name, e.g. "Editor" or "Mini command bar". */
  appName: string;
  /** Extension point id, e.g. `editor.command` or `palette.commands`. */
  point: string;
  /** Plain title of the extension point. */
  pointTitle: string;
  /** Semver range declared in `extends[].range`, e.g. `^1.0.0`. */
  range: string;
  slot: AddonSlot;
  /** Whether the host app is installed on this Mini (always true for `mini.shell`). */
  installed?: boolean;
}

export interface AddonCommandDraft {
  /** Lowercase id unique within this add-on (`[a-z0-9][a-z0-9._-]{0,63}`). */
  id: string;
  title: string;
  description?: string;
  /** For `context-menu`: only show when text is selected. */
  needs?: "selection";
  /** For `palette.commands`: whether the command writes local storage/notifies (`local`) or reads/transforms only (`none`). Context-menu commands are always `none`. */
  sideEffect?: "none" | "local";
  /** Body of `async function run(input, ctx) { ... }`. */
  code: string;
}

export interface AddonDraft {
  hostApp: string;
  hostAppName: string;
  point: string;
  pointTitle: string;
  range: string;
  slot: AddonSlot;
  commands: AddonCommandDraft[];
  capabilities: AddonCap[];
  sampleInput?: string;
}

export interface AddonPreset {
  id: string;
  title: string;
  sub: string;
  slot: AddonSlot;
  target: Pick<AddonTarget, "app" | "appName" | "point" | "pointTitle" | "range" | "slot">;
  name: string;
  description: string;
  icon: string;
  capabilities: AddonCap[];
  sampleInput: string;
  commands: AddonCommandDraft[];
}

export const EDITOR_TARGET: AddonTarget = {
  app: "dev.mini.editor",
  appName: "Editor",
  point: "editor.command",
  pointTitle: "Commands in Editor's More menu",
  range: "^1.0.0",
  slot: "context-menu",
};

export const COMMAND_BAR_TARGET: AddonTarget = {
  app: SHELL_HOST_ID,
  appName: "Command bar",
  point: PALETTE_COMMANDS_POINT,
  pointTitle: "Commands in Mini's command bar",
  range: "^1.0.0",
  slot: "palette.commands",
  installed: true,
};

export const ADDON_PRESETS: readonly AddonPreset[] = [
  {
    id: "sort-lines",
    title: "Sort lines",
    sub: "Sort and deduplicate lines in the Editor",
    slot: "context-menu",
    target: EDITOR_TARGET,
    name: "Line tools",
    description: "Sort lines alphabetically and remove duplicate lines in the Editor.",
    icon: "list",
    capabilities: [],
    sampleInput: "orange\napple\nbanana\napple\ncherry",
    commands: [
      {
        id: "sort-lines",
        title: "Sort lines A to Z",
        description: "Sort the selected lines or whole file alphabetically.",
        code: [
          'const lines = String(input.text ?? "").split("\\n");',
          "const sorted = [...lines].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: \"base\" }));",
          'return { text: sorted.join("\\n"), message: `Sorted ${sorted.length} lines.` };',
        ].join("\n"),
      },
      {
        id: "unique-lines",
        title: "Remove duplicate lines",
        description: "Keep the first copy of each line in order.",
        code: [
          'const lines = String(input.text ?? "").split("\\n");',
          "const seen = new Set();",
          "const out = lines.filter((line) => (seen.has(line) ? false : (seen.add(line), true)));",
          "const removed = lines.length - out.length;",
          'return { text: out.join("\\n"), message: removed ? `Removed ${removed} duplicate ${removed === 1 ? "line" : "lines"}.` : "No duplicate lines found." };',
        ].join("\n"),
      },
    ],
  },
  {
    id: "format-json",
    title: "Format JSON",
    sub: "Pretty-print or compact JSON in the Editor",
    slot: "context-menu",
    target: EDITOR_TARGET,
    name: "JSON helper",
    description: "Pretty-print or compact JSON right inside the Editor.",
    icon: "code",
    capabilities: [],
    sampleInput: '{"name":"Mini","features":["apps","add-ons","themes"],"ready":true}',
    commands: [
      {
        id: "format-json",
        title: "Format JSON",
        description: "Pretty-print JSON with two-space indentation.",
        code: [
          "try {",
          '  const parsed = JSON.parse(String(input.text ?? ""));',
          '  return { text: JSON.stringify(parsed, null, 2) + "\\n", message: "Formatted JSON." };',
          "} catch (err) {",
          '  return { message: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}` };',
          "}",
        ].join("\n"),
      },
      {
        id: "minify-json",
        title: "Compact JSON",
        description: "Turn formatted JSON into one compact line.",
        needs: "selection",
        code: [
          "try {",
          '  const parsed = JSON.parse(String(input.text ?? ""));',
          '  return { text: JSON.stringify(parsed), message: "Compacted JSON." };',
          "} catch (err) {",
          '  return { message: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}` };',
          "}",
        ].join("\n"),
      },
    ],
  },
  {
    id: "clean-whitespace",
    title: "Clean whitespace",
    sub: "Trim trailing spaces and extra blank lines",
    slot: "context-menu",
    target: EDITOR_TARGET,
    name: "Whitespace cleaner",
    description: "Trim trailing spaces and collapse repeated blank lines in the Editor.",
    icon: "wand",
    capabilities: [],
    sampleInput: "Heading   \n\n\n\nFirst paragraph.  \nSecond line.\t\n",
    commands: [
      {
        id: "clean-whitespace",
        title: "Clean whitespace",
        description: "Remove trailing spaces and collapse three or more blank lines.",
        code: [
          'const raw = String(input.text ?? "").replace(/\\r\\n?/g, "\\n");',
          'const cleaned = raw.split("\\n").map((l) => l.replace(/[ \\t]+$/g, "")).join("\\n").replace(/\\n{3,}/g, "\\n\\n");',
          'return { text: cleaned, message: cleaned === raw ? "Already clean." : "Cleaned whitespace." };',
        ].join("\n"),
      },
    ],
  },
  {
    id: "extract-todos",
    title: "Count to-dos",
    sub: "Summarise open TODOs and checkboxes in a file",
    slot: "context-menu",
    target: EDITOR_TARGET,
    name: "To-do summary",
    description: "Count open TODO, FIXME and unchecked Markdown tasks in the open file.",
    icon: "check",
    capabilities: [],
    sampleInput: "// TODO: add unit tests\n- [ ] Write docs\n- [x] Ship release\n// FIXME: handle empty input",
    commands: [
      {
        id: "count-todos",
        title: "Count open to-dos",
        description: "Show how many TODO, FIXME or unchecked tasks are in the text.",
        code: [
          'const lines = String(input.text ?? "").split("\\n");',
          "const hits = lines.filter((l) => /\\b(?:TODO|FIXME)\\b|- \\[ \\]/i.test(l));",
          'return { message: hits.length ? `${hits.length} open ${hits.length === 1 ? "to-do" : "to-dos"} found.` : "No open to-dos found." };',
        ].join("\n"),
      },
    ],
  },
  {
    id: "quick-slug",
    title: "Command bar text helper",
    sub: "Add a quick slug & word count command to Mini's command bar",
    slot: "palette.commands",
    target: COMMAND_BAR_TARGET,
    name: "Quick text tools",
    description: "Turn phrases into clean slugs and count words from Mini's command bar.",
    icon: "zap",
    capabilities: [],
    sampleInput: "Launch Plan Q2 — Final Draft!",
    commands: [
      {
        id: "make-slug",
        title: "Turn text into a slug",
        description: "Convert a title or phrase into a lowercase hyphenated slug.",
        sideEffect: "none",
        code: [
          'const raw = String(input?.text ?? "").trim();',
          'if (!raw) return { message: "Pass some text to turn into a slug.", result: "" };',
          'const slug = raw.toLowerCase().normalize("NFKD").replace(/[\\u0300-\\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");',
          'return { result: slug, message: `Slug: ${slug}` };',
        ].join("\n"),
      },
      {
        id: "word-count",
        title: "Count words",
        description: "Count words and characters in a piece of text.",
        sideEffect: "none",
        code: [
          'const raw = String(input?.text ?? "").trim();',
          "const words = raw ? raw.split(/\\s+/).length : 0;",
          'return { result: `${words} words, ${raw.length} characters`, message: `${words} ${words === 1 ? "word" : "words"}, ${raw.length} characters.` };',
        ].join("\n"),
      },
    ],
  },
  {
    id: "quick-counter",
    title: "Command bar counter",
    sub: "Track a running tally right from Mini's command bar",
    slot: "palette.commands",
    target: COMMAND_BAR_TARGET,
    name: "Quick counter",
    description: "Increment or reset a saved counter from Mini's command bar.",
    icon: "flag",
    capabilities: ["storage.kv", "notify"],
    sampleInput: "",
    commands: [
      {
        id: "bump",
        title: "Add 1 to counter",
        description: "Increment the saved counter and show the new total.",
        sideEffect: "local",
        code: [
          'const cur = Number((await ctx.cap("storage.kv", "get", { key: "count" }))?.value ?? 0) || 0;',
          "const next = cur + 1;",
          'await ctx.cap("storage.kv", "set", { key: "count", value: next });',
          'await ctx.cap("notify", "toast", { text: `Counter is now ${next}.` });',
          'return { count: next, message: `Counter is now ${next}.` };',
        ].join("\n"),
      },
      {
        id: "reset",
        title: "Reset counter",
        description: "Set the saved counter back to zero.",
        sideEffect: "local",
        code: [
          'await ctx.cap("storage.kv", "set", { key: "count", value: 0 });',
          'return { count: 0, message: "Counter reset to 0." };',
        ].join("\n"),
      },
    ],
  },
];

const CMD_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const APP_ID_RE = /^[a-z0-9.-]{3,100}$/;
const POINT_ID_RE = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
const RANGE_RE = /^(\*|[~^=<>]{0,2}\d+\.\d+\.\d+(?:\s+[~^=<>]{0,2}\d+\.\d+\.\d+)*)$/;

const cleanLine = (v: unknown, max: number) =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strips control characters from user-supplied labels
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

export function addonCommandId(raw: string, fallback = "run"): string {
  const s = slug(raw).replace(/[^a-z0-9._-]/g, "");
  return CMD_ID_RE.test(s) ? s : fallback;
}

/** Action id for one command of an add-on. Global in Mini, so prefixed by the add-on's own app id. */
export function addonActionId(appId: string, commandId: string): string {
  const ns = appId.trim().toLowerCase().replace(/[^a-z0-9_.-]+/g, "-") || "addon";
  return `${ns}.${addonCommandId(commandId)}.v1`;
}

/**
 * Discovers every extension point on this Mini from `/api/v1/apps`, plus Mini's command bar (`mini.shell` `palette.commands`)
 * and Editor (`dev.mini.editor` `editor.command`) as built-in targets.
 */
export function discoverExtensionTargets(installedApps: unknown): AddonTarget[] {
  const out: AddonTarget[] = [COMMAND_BAR_TARGET];
  const seen = new Set<string>([`${COMMAND_BAR_TARGET.app}:${COMMAND_BAR_TARGET.point}`]);
  const rows = Array.isArray(installedApps) ? installedApps : [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as { id?: unknown; name?: unknown; enabled?: unknown; manifest?: Record<string, unknown> };
    if (r.enabled === false) continue;
    const m = r.manifest && typeof r.manifest === "object" ? r.manifest : r;
    const app = typeof r.id === "string" ? r.id : typeof m.id === "string" ? m.id : "";
    if (!APP_ID_RE.test(app)) continue;
    const appName = cleanLine(r.name ?? m.name, 40) || app;
    for (const ep of extensionPointsOf(m)) {
      const key = `${app}:${ep.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const major = ep.version.split(".")[0] ?? "1";
      out.push({
        app,
        appName,
        point: ep.id,
        pointTitle: ep.title,
        range: `^${major}.0.0`,
        slot: "context-menu",
        installed: true,
      });
    }
  }
  const editorKey = `${EDITOR_TARGET.app}:${EDITOR_TARGET.point}`;
  if (!seen.has(editorKey)) out.push({ ...EDITOR_TARGET, installed: false });
  return out;
}

/** Checks an add-on specification for contract, limit, and JS syntax issues. */
export function addonProblems(addon: AddonDraft): string[] {
  const out: string[] = [];
  if (!APP_ID_RE.test(addon.hostApp)) out.push("Choose which Mini app or command bar this add-on extends.");
  if (!POINT_ID_RE.test(addon.point)) out.push(`Extension point "${addon.point}" must look like editor.command or palette.commands.`);
  if (!RANGE_RE.test(addon.range.trim())) out.push(`Version range "${addon.range}" must look like ^1.0.0.`);
  if (!addon.commands.length) out.push("Add at least one command.");
  if (addon.commands.length > PALETTE_COMMANDS_MAX) out.push(`An add-on can have at most ${PALETTE_COMMANDS_MAX} commands.`);
  const ids = new Set<string>();
  for (const [i, cmd] of addon.commands.entries()) {
    const label = cmd.title.trim() || `Command ${i + 1}`;
    if (!CMD_ID_RE.test(cmd.id)) out.push(`"${label}" needs a lowercase id using letters, digits or dashes.`);
    else if (ids.has(cmd.id)) out.push(`Command id "${cmd.id}" is used twice.`);
    else ids.add(cmd.id);
    const title = cleanLine(cmd.title, COMMAND_TITLE_MAX + 10);
    if (!title) out.push(`Command ${i + 1} needs a title.`);
    else if (title.length > COMMAND_TITLE_MAX) out.push(`"${title.slice(0, 24)}…" title must be at most ${COMMAND_TITLE_MAX} characters.`);
    if (cmd.description && cleanLine(cmd.description, COMMAND_DESCRIPTION_MAX + 10).length > COMMAND_DESCRIPTION_MAX) {
      out.push(`"${label}" description must be at most ${COMMAND_DESCRIPTION_MAX} characters.`);
    }
    if (!cmd.code.trim()) {
      out.push(`"${label}" needs code to run.`);
    } else {
      try {
        // Syntax check only — never executes code here.
        // biome-ignore lint/security/noGlobalEval: syntax validation via Function constructor without invocation
        new Function("input", "ctx", `return (async () => {\n${cmd.code}\n})();`);
      } catch (err) {
        out.push(`"${label}" has a JavaScript syntax error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return out;
}

/** Generates standalone QuickJS-ready `worker.js` for an add-on draft (no imports, default export). */
export function addonWorkerSource(appId: string, addon: AddonDraft): string {
  const entries = addon.commands.map((cmd) => {
    const actionId = addonActionId(appId, cmd.id);
    const body = cmd.code
      .split("\n")
      .map((line) => `    ${line}`)
      .join("\n");
    return `  ${JSON.stringify(actionId)}: async (input, ctx) => {\n${body}\n  }`;
  });
  return [
    `// Mini Add-on worker made by Builder (${addon.hostAppName} · ${addon.point}).`,
    "export default {",
    entries.join(",\n"),
    "};",
    "",
  ].join("\n");
}

/** Generates a 100% contract-valid `kind: "plugin"` manifest for an add-on draft. */
export function addonManifest(draft: Draft, addon: AddonDraft): Record<string, unknown> {
  const layers = Object.keys(iconLayerFiles(draft));
  const isPalette = addon.slot === "palette.commands";
  const actions = addon.commands.map((cmd) => {
    const actionId = addonActionId(draft.id, cmd.id);
    const title = cleanLine(cmd.title, COMMAND_TITLE_MAX) || "Run command";
    const description = cleanLine(cmd.description, COMMAND_DESCRIPTION_MAX) || `${title} (${addon.hostAppName} add-on).`;
    return {
      id: actionId,
      title,
      description,
      input: isPalette
        ? { type: "object", properties: { text: { type: "string", description: "Optional input text for the command." } } }
        : {
            type: "object",
            properties: {
              text: { type: "string", description: "Selected text or full open document." },
              scope: { type: "string", enum: ["selection", "file"] },
              name: { type: "string" },
              language: { type: "string" },
            },
          },
      output: isPalette
        ? { type: "object", properties: { message: { type: "string" }, result: { type: "string" } } }
        : { type: "object", properties: { text: { type: "string" }, message: { type: "string" } } },
      // Context-menu add-ons must always have sideEffect "none" (sdk/types/extensionPoints.ts `menuItemsOf`).
      sideEffect: isPalette ? (cmd.sideEffect === "local" ? "local" : "none") : "none",
      handler: "worker",
    };
  });

  const contributes = isPalette
    ? {
        [PALETTE_COMMANDS_POINT]: addon.commands.map((cmd) => ({
          id: cmd.id,
          title: cleanLine(cmd.title, COMMAND_TITLE_MAX) || "Run command",
          ...(cleanLine(cmd.description, COMMAND_DESCRIPTION_MAX) ? { description: cleanLine(cmd.description, COMMAND_DESCRIPTION_MAX) } : {}),
          action: addonActionId(draft.id, cmd.id),
        })),
      }
    : {
        [addon.point]: addon.commands.map((cmd) => ({
          id: cmd.id,
          title: cleanLine(cmd.title, COMMAND_TITLE_MAX) || "Run command",
          ...(cleanLine(cmd.description, COMMAND_DESCRIPTION_MAX) ? { description: cleanLine(cmd.description, COMMAND_DESCRIPTION_MAX) } : {}),
          ...(cmd.needs === "selection" ? { needs: "selection" } : {}),
          handlers: { run: addonActionId(draft.id, cmd.id) },
        })),
      };

  const caps = (isPalette ? addon.capabilities : []).map((id) => ({
    id,
    reason: defaultReason(id) || `Needed by ${draft.name || "this add-on"}.`,
  }));

  return {
    schema: "mini.app/v1",
    id: draft.id,
    name: draft.name,
    version: draft.version,
    publisher: { id: draft.publisherId, name: draft.publisherName },
    description: draft.description || `Adds commands to ${addon.hostAppName}.`,
    icon: "icon.svg",
    ...(layers.length ? { iconLayers: layers } : {}),
    category: "developer",
    kind: "plugin",
    entry: { worker: "worker.js" },
    extends: [{ app: addon.hostApp, point: addon.point, range: addon.range }],
    contributes,
    actions,
    capabilities: caps,
    roles: ["desktop", "server"],
    minHost: "0.1.0",
  };
}

/** Package files for `installPackage(draft)` when `draft.addon` is present. */
export function addonPackageFiles(draft: Draft, addon: AddonDraft): Record<string, string> {
  return {
    "manifest.json": JSON.stringify(addonManifest(draft, addon)),
    "icon.svg": faceSvg(faceOf(draft)),
    ...iconLayerFiles(draft),
    "worker.js": addonWorkerSource(draft.id, addon),
  };
}

/** Plain-language facts shown in PublishMenu for an add-on draft. */
export function addonSurfaceNotes(addon: AddonDraft): string[] {
  const names = addon.commands.map((c) => c.title.trim()).filter(Boolean);
  const count = names.length;
  const where = addon.slot === "palette.commands" ? "Mini's command bar" : `${addon.hostAppName} (${addon.pointTitle})`;
  const out = [
    `Adds ${count} ${count === 1 ? "command" : "commands"} to ${where}: ${names.slice(0, 3).join(", ")}${count > 3 ? ` and ${count - 3} more` : ""}.`,
  ];
  if (addon.slot === "context-menu") {
    out.push(`It only sees text you send from ${addon.hostAppName} and never changes files itself.`);
  }
  if (addon.slot === "palette.commands" && addon.capabilities.includes("storage.kv")) {
    out.push("Keeps its own saved state in Mini.");
  }
  return out;
}

export interface AddonTestResult {
  ok: boolean;
  output?: Record<string, unknown>;
  text?: string;
  message?: string;
  toasts: string[];
  error?: string;
}

/**
 * Runs one add-on command safely in memory with a fake KV and notify stub so a person (or Agent) can verify it works
 * before adding it to Mini.
 */
export async function testAddonCommand(cmd: AddonCommandDraft, addon: AddonDraft, sampleText: string): Promise<AddonTestResult> {
  const kv = new Map<string, unknown>();
  const toasts: string[] = [];
  const ctx = {
    actor: { kind: "user" },
    context: { workspace: "local:preview" },
    settings: {},
    log: () => {},
    cap: async (capability: string, op: string, args: Record<string, unknown> = {}) => {
      if (capability === "storage.kv" && addon.capabilities.includes("storage.kv")) {
        const key = String(args.key ?? "");
        if (op === "get") return { value: kv.has(key) ? structuredClone(kv.get(key)) : null };
        if (op === "set") {
          kv.set(key, structuredClone(args.value));
          return {};
        }
        if (op === "delete") {
          kv.delete(key);
          return {};
        }
        if (op === "list") return { keys: [...kv.keys()].filter((k) => !args.prefix || k.startsWith(String(args.prefix))) };
      }
      if (capability === "notify" && addon.capabilities.includes("notify") && op === "toast") {
        if (typeof args.text === "string" && args.text.trim()) toasts.push(args.text.trim());
        return { ok: true };
      }
      throw new Error(`Capability ${capability} is not enabled on this add-on.`);
    },
  };
  const input =
    addon.slot === "palette.commands"
      ? { text: sampleText }
      : { text: sampleText, scope: cmd.needs === "selection" ? "selection" : "file", name: "example.txt", language: "txt" };
  try {
    const fn = new Function("input", "ctx", `return (async () => {\n${cmd.code}\n})();`) as (i: unknown, c: unknown) => Promise<unknown>;
    const raw = await Promise.race([
      Promise.resolve(fn(input, ctx)),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Command timed out after 2 seconds.")), 2000)),
    ]);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, toasts, error: "Return an object, for example { text, message } or { message }." };
    }
    const output = raw as Record<string, unknown>;
    const text = typeof output.text === "string" ? output.text : typeof output.result === "string" ? output.result : undefined;
    const message = typeof output.message === "string" ? cleanLine(output.message, 200) : undefined;
    if (addon.slot === "context-menu" && text === undefined && message === undefined) {
      return { ok: false, output, toasts, error: `${addon.hostAppName} expects { text } or { message } back.` };
    }
    return { ok: true, output, ...(text !== undefined ? { text } : {}), ...(message ? { message } : {}), toasts };
  } catch (err) {
    return { ok: false, toasts, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface BuildAddonInput {
  name: string;
  description?: string;
  icon?: string;
  target: Pick<AddonTarget, "app" | "appName" | "point" | "pointTitle" | "range" | "slot">;
  commands: AddonCommandDraft[];
  capabilities?: AddonCap[];
  sampleInput?: string;
}

/** Builds a complete, valid `Draft` representing a Mini Add-on (`kind: "plugin"`), ready to test and install. */
export function buildAddonDraft(input: BuildAddonInput, base: Draft = draftOf("focus"), projectId?: string): Draft {
  const checked = checkAddonName(input.name);
  if (checked.error) throw Object.assign(new Error(checked.error), { code: "invalid_input" });
  const name = checked.name;
  const slot: AddonSlot = input.target.app === SHELL_HOST_ID && input.target.point === PALETTE_COMMANDS_POINT ? "palette.commands" : "context-menu";
  const seen = new Set<string>();
  const commands: AddonCommandDraft[] = input.commands.slice(0, PALETTE_COMMANDS_MAX).map((c, i) => {
    const baseId = addonCommandId(c.id || c.title, `command-${i + 1}`);
    let id = baseId;
    let n = 2;
    while (seen.has(id)) id = `${baseId.slice(0, 56)}-${n++}`;
    seen.add(id);
    const title = cleanLine(c.title, COMMAND_TITLE_MAX) || `Command ${i + 1}`;
    const description = cleanLine(c.description, COMMAND_DESCRIPTION_MAX);
    return {
      id,
      title,
      ...(description ? { description } : {}),
      ...(slot === "context-menu" && c.needs === "selection" ? { needs: "selection" as const } : {}),
      ...(slot === "palette.commands" ? { sideEffect: c.sideEffect === "local" ? ("local" as const) : ("none" as const) } : { sideEffect: "none" as const }),
      code: typeof c.code === "string" ? c.code : "",
    };
  });
  const capabilities: AddonCap[] = slot === "palette.commands" ? [...new Set((input.capabilities ?? []).filter((c): c is AddonCap => c === "storage.kv" || c === "notify"))] : [];
  const addon: AddonDraft = {
    hostApp: input.target.app,
    hostAppName: cleanLine(input.target.appName, 40) || input.target.app,
    point: input.target.point,
    pointTitle: cleanLine(input.target.pointTitle, 60) || input.target.point,
    range: input.target.range.trim() || "^1.0.0",
    slot,
    commands,
    capabilities,
    ...(typeof input.sampleInput === "string" ? { sampleInput: input.sampleInput.slice(0, 4000) } : {}),
  };
  const problems = addonProblems(addon);
  if (problems.length) throw Object.assign(new Error(problems[0]!), { code: "invalid_input" });

  const publisherId = base.publisherId && !isReserved(base.publisherId) ? base.publisherId : "acme";
  const publisherName = base.publisherName || "Acme";
  const id = suggestAddonId(name, publisherId);
  const description = cleanLine(input.description, 300) || `Adds ${commands.map((c) => c.title).join(", ")} to ${addon.hostAppName}.`;
  const capDrafts: CapDraft[] = capabilities.map((cid) => ({ id: cid, reason: defaultReason(cid) || `Needed by ${name}.` }));
  const worker = addonWorkerSource(id, addon);

  return {
    ...draftOf("focus"),
    ...(projectId ? { projectId } : {}),
    id,
    name,
    version: "0.1.0",
    description,
    publisherId,
    publisherName,
    surfaces: [],
    capabilities: capDrafts,
    icon: { glyph: input.icon || "puzzle", colour: base.icon?.colour ?? "plum" },
    files: { view: "", styles: "", worker, skill: "", bot: "" },
    addon,
  };
}

/** Revives an `AddonDraft` from storage; returns undefined if absent or damaged. */
export function reviveAddon(raw: unknown): AddonDraft | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Partial<AddonDraft>;
  if (typeof r.hostApp !== "string" || !APP_ID_RE.test(r.hostApp)) return undefined;
  if (typeof r.point !== "string" || !POINT_ID_RE.test(r.point)) return undefined;
  if (!Array.isArray(r.commands) || r.commands.length === 0) return undefined;
  const slot: AddonSlot = r.slot === "palette.commands" ? "palette.commands" : "context-menu";
  const commands: AddonCommandDraft[] = [];
  for (const c of r.commands.slice(0, PALETTE_COMMANDS_MAX)) {
    if (!c || typeof c !== "object") continue;
    const item = c as Partial<AddonCommandDraft>;
    if (typeof item.id !== "string" || !CMD_ID_RE.test(item.id) || typeof item.title !== "string" || typeof item.code !== "string") continue;
    commands.push({
      id: item.id,
      title: cleanLine(item.title, COMMAND_TITLE_MAX) || item.id,
      ...(typeof item.description === "string" && item.description.trim() ? { description: cleanLine(item.description, COMMAND_DESCRIPTION_MAX) } : {}),
      ...(item.needs === "selection" ? { needs: "selection" as const } : {}),
      ...(item.sideEffect === "local" || item.sideEffect === "none" ? { sideEffect: item.sideEffect } : {}),
      code: item.code,
    });
  }
  if (!commands.length) return undefined;
  const capabilities = Array.isArray(r.capabilities) ? r.capabilities.filter((c): c is AddonCap => c === "storage.kv" || c === "notify") : [];
  return {
    hostApp: r.hostApp,
    hostAppName: cleanLine(r.hostAppName, 40) || r.hostApp,
    point: r.point,
    pointTitle: cleanLine(r.pointTitle, 60) || r.point,
    range: typeof r.range === "string" && RANGE_RE.test(r.range.trim()) ? r.range.trim() : "^1.0.0",
    slot,
    commands,
    capabilities,
    ...(typeof r.sampleInput === "string" ? { sampleInput: r.sampleInput.slice(0, 4000) } : {}),
  };
}
