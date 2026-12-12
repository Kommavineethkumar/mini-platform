// Lasso settings: the words and small decisions behind the editor (the shortcut model itself is state/lassoActions.ts).
import type { ActionInfo } from "@mini/types";
import type { ShellApp } from "../../api/client";
import { fillTemplate, type LassoAction, type LassoContext, type LassoOn, type LassoRun } from "../../state/lassoActions";

export const PLACEHOLDERS = ["{text}", "{url}", "{title}", "{app}"] as const;

/** The intents a shortcut can send (CONTRACT § 3.8); file intents are left out because a selection has no file. */
export const SEND_INTENTS: { value: string; label: string }[] = [
  { value: "create.note", label: "Create a note" },
  { value: "create.task", label: "Create a task" },
  { value: "ask.agent", label: "Ask the Agent" },
  { value: "share.text", label: "Share the text" },
  { value: "share.url", label: "Share the page link" },
  { value: "open.url", label: "Open a link" },
];

export const KIND_OPTIONS: { value: LassoRun["kind"]; label: string }[] = [
  { value: "prompt", label: "Ask the Agent" },
  { value: "copy", label: "Copy" },
  { value: "url", label: "Open a link" },
  { value: "intent", label: "Send to another app" },
  { value: "action", label: "Run an app action" },
];

export const ON_OPTIONS: { value: LassoOn; label: string }[] = [
  { value: "text", label: "Selected text" },
  { value: "image", label: "Captured image" },
  { value: "any", label: "Both" },
];

export const SAMPLE: LassoContext = { kind: "text", text: "a sample sentence", app: "app", appName: "Browser", url: "https://example.com/page", title: "Example page" };

/** A fresh run of the chosen kind; switching kinds must not carry fields that mean nothing for the new one. */
export function defaultRun(kind: LassoRun["kind"]): LassoRun {
  switch (kind) {
    case "prompt": return { kind, template: "{text}" };
    case "copy": return { kind };
    case "url": return { kind, template: "https://example.com/?q={text}" };
    case "intent": return { kind, intent: "create.note" };
    case "action": return { kind, action: "", input: "{\"text\": \"{text}\"}" };
  }
}

export const intentLabel = (intent: string) => SEND_INTENTS.find((i) => i.value === intent)?.label ?? intent;

const ON_WORD: Record<LassoOn, string> = { text: "text", image: "image", any: "text or image" };

/** One line saying what a shortcut does, e.g. "Asks the Agent · text". */
export function runSummary(a: LassoAction, appName: (id: string) => string = (id) => id): string {
  const r = a.run;
  switch (r.kind) {
    case "prompt": return `Asks the Agent · ${ON_WORD[a.on]}`;
    case "copy": return `Copies · ${ON_WORD[a.on]}`;
    case "url": return "Opens a link";
    case "intent": return `Sends to ${intentLabel(r.intent).toLowerCase()}${r.handler ? ` in ${appName(r.handler.split("/")[0] ?? r.handler)}` : ""}`;
    case "action": return `Runs ${r.action || "an app action"}`;
  }
}

/** "Only on github.com", "Only in Browser", or nothing when it shows everywhere. */
export function scopeSummary(a: LassoAction, appName: (id: string) => string = (id) => id): string {
  const apps = (a.scope?.apps ?? []).map(appName), urls = a.scope?.urls ?? [];
  const parts: string[] = [];
  if (apps.length) parts.push(`in ${apps.join(", ")}`);
  if (urls.length) parts.push(`on ${urls.join(", ")}`);
  return parts.length ? `Only ${parts.join(" or ")}` : "";
}

/** One pattern per line (commas work too); blanks dropped. */
export function parsePatterns(text: string): string[] {
  return text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
}

/** The scope as the editor keeps it: empty lists are dropped so "everywhere" is stored as no scope. */
export function withScope(a: LassoAction, apps: string[], urls: string[]): LassoAction {
  const { scope: _drop, ...rest } = a;
  return apps.length || urls.length ? { ...rest, scope: { ...(apps.length ? { apps } : {}), ...(urls.length ? { urls } : {}) } } : rest;
}

/** What a text template gives for the sample selection (a link is shown encoded, as it is sent). */
export function previewLine(r: LassoRun): string | null {
  if (r.kind === "prompt") return fillTemplate(r.template, SAMPLE, "plain");
  if (r.kind === "url") return fillTemplate(r.template, SAMPLE, "url");
  return null;
}

/** The declared fields of an action's input schema, e.g. "text (required), title". Null when it declares none. */
export function inputHint(schema: unknown): string | null {
  if (!schema || typeof schema !== "object") return null;
  const s = schema as { properties?: unknown; required?: unknown };
  if (!s.properties || typeof s.properties !== "object") return null;
  const req = new Set(Array.isArray(s.required) ? s.required.filter((x): x is string => typeof x === "string") : []);
  const names = Object.keys(s.properties);
  return names.length ? names.map((n) => (req.has(n) ? `${n} (required)` : n)).join(", ") : null;
}

export interface HandlerChoice { id: string; label: string }

/** Installed apps that take `intent`, as the host names them (`app/action` or `app/view:name`, crates/mini-host/src/intents.rs). */
export function handlersFor(apps: readonly ShellApp[], intent: string): HandlerChoice[] {
  const out: HandlerChoice[] = [];
  for (const app of apps) {
    if (!app.enabled) continue;
    for (const d of app.manifest.intents ?? []) {
      if (d.intent !== intent) continue;
      const tail = d.action ?? (d.view ? `view:${d.view}` : null);
      if (tail) out.push({ id: `${app.id}/${tail}`, label: `${app.manifest.name} · ${d.title}` });
    }
  }
  return out;
}

export interface ActionChoice { id: string; title: string; input?: unknown }

/** An action as `GET /actions` lists it (`api.actions()`): with its app and its whole input schema. */
export type ActionRow = Pick<ActionInfo, "appId" | "id" | "title" | "handler" | "input">;

/** The actions app `appId` declares, from `actions` (headless ones only: a Lasso shortcut cannot open a view to fill in). */
export function actionsOf(actions: readonly ActionRow[], appId: string | undefined): ActionChoice[] {
  if (!appId) return [];
  return actions.filter((x) => x.appId === appId && x.handler !== "ui").map((x) => ({ id: x.id, title: x.title, input: x.input }));
}

/** The app among `apps` that declares `actionId`, per `actions`. */
export function appOfAction<A extends { id: string }>(apps: readonly A[], actions: readonly ActionRow[], actionId: string): A | undefined {
  return apps.find((a) => actions.some((x) => x.appId === a.id && x.id === actionId));
}
