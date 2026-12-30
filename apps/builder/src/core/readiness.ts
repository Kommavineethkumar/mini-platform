// Readiness and least privilege: one score and a short list of checks that say whether the app asks for no more than it uses,
// classifies every action, backs every widget with a handler, and takes its colours from the kit. Pure, like validate.ts.
import { blueprint, partsOf } from "./blueprints";
import { capabilityName, review, usedCapabilities, writesFiles } from "./capabilities";
import { hardcodedColors } from "./css";
import { appCapabilities, draftToManifest } from "./generate";
import type { CapDraft, Draft, Fix } from "./types";
import { checkWidgetDef, type WidgetDef } from "./widget";

export type CheckStatus = "pass" | "warn" | "fail";
export interface ReadinessCheck {
  id: "caps.unused" | "caps.wide" | "caps.reasons" | "actions.side-effect" | "widgets.parity" | "handlers.parity" | "styles.tokens";
  title: string;
  status: CheckStatus;
  /** One line: what passed, or what is wrong. */
  detail: string;
  /** Each thing found, when there is more than the one line says. */
  items: string[];
  fix?: Fix;
}
export interface Readiness { score: number; label: "Ready" | "Nearly ready" | "Needs work"; checks: ReadinessCheck[] }

const WEIGHT: Record<ReadinessCheck["id"], number> = {
  "caps.unused": 15, "caps.wide": 15, "caps.reasons": 10, "actions.side-effect": 20, "widgets.parity": 20, "handlers.parity": 10, "styles.tokens": 10,
};
export const SIDE_EFFECTS = ["none", "local", "external", "destructive"] as const;

/** The action ids the worker has a handler for: the quoted keys of its `defineWorker({ … })` table. */
export function workerHandlers(worker: string): string[] {
  return [...new Set([...worker.matchAll(/["'`]([A-Za-z0-9_.-]+\.v\d+)["'`]\s*(?=\(|:)/g)].map((m) => m[1]))];
}

/** The text of one handler: from its key to the next handler's key. Enough to ask "does it return a kind?". */
function handlerBody(worker: string, id: string): string {
  const at = worker.search(new RegExp(`["'\`]${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]\\s*(?:\\(|:)`));
  if (at < 0) return "";
  const rest = worker.slice(at + id.length + 2);
  const next = rest.search(/["'`][A-Za-z0-9_.-]+\.v\d+["'`]\s*(?:\(|:)/);
  return next < 0 ? rest : rest.slice(0, next);
}

/** What Builder itself sees to in an app made in the chat. */
const FROM_ITS_PAGE: ReadonlySet<ReadinessCheck["id"]> = new Set(["caps.unused", "handlers.parity", "styles.tokens"]);

export interface ReadinessInput {
  manifest: { actions?: any[]; widgets?: any[]; views?: any[] };
  capabilities: CapDraft[];
  worker: string;
  view: string;
  styles: string;
  /** Handlers the worker may carry for a surface that is switched off: not counted as strays. */
  knownActions?: string[];
  /**
   * An app made in the chat. Builder reads what it asks for from its page and writes its worker when it packs the app, so these agree
   * by themselves and are not checked. A fix would change the template it started from, so none is offered.
   */
  made?: boolean;
}

export function checkReadiness(i: ReadinessInput): Readiness {
  const actions: any[] = Array.isArray(i.manifest.actions) ? i.manifest.actions : [];
  const widgets: any[] = Array.isArray(i.manifest.widgets) ? i.manifest.widgets : [];
  const hasView = Array.isArray(i.manifest.views) && i.manifest.views.length > 0;
  const code = hasView ? [i.worker, i.view] : [i.worker];
  const checks: ReadinessCheck[] = [];
  const add = (id: ReadinessCheck["id"], title: string, fails: string[], warns: string[], pass: string, repair?: Fix) => {
    if (i.made && FROM_ITS_PAGE.has(id)) return;
    const fix = i.made ? undefined : repair;
    const items = [...fails, ...warns];
    checks.push({ id, title, status: fails.length ? "fail" : warns.length ? "warn" : "pass", detail: items.length === 0 ? pass : items.length === 1 ? items[0] : `${items.length} things to look at.`, items: items.length > 1 ? items : [], ...(fix && items.length ? { fix } : {}) });
  };

  // ---- least privilege
  const used = usedCapabilities(...code);
  const unused = i.capabilities.filter((c) => !used.includes(c.id));
  add("caps.unused", "Asks only for what the code uses", [], unused.map((c) => `${capabilityName(c.id)} is asked for, but the code never uses it.`),
    i.capabilities.length ? "Every permission is used by the code." : "It asks for no permissions.",
    unused[0] ? { kind: "removeCapability", id: unused[0].id, label: `Remove ${capabilityName(unused[0].id)}` } : undefined);

  const wideFail: string[] = [], wideWarn: string[] = [];
  let wideFix: Fix | undefined;
  for (const c of i.capabilities) {
    if (c.id === "net.fetch") {
      const hosts = c.hosts ?? [];
      if (!hosts.length) wideFail.push("net.fetch lists no hosts, so the review reads “any website”.");
      else if (hosts.some((h) => h === "*" || h === "*.*")) { wideFail.push("net.fetch allows any website. List the hosts instead."); wideFix ??= { kind: "setHosts", id: c.id, hosts: hosts.filter((h) => h !== "*" && h !== "*.*"), label: "Remove the wildcard" }; }
    }
    if (c.id === "host.fs") {
      if ((c.roots ?? []).some((r) => r === "~" || r === "${home}" || r === "/")) wideFail.push("host.fs reaches the whole home folder. Name the one folder the app needs.");
      if (c.mode === "rw" && !writesFiles(...code)) { wideWarn.push("host.fs asks to change files, but the code only reads them."); wideFix ??= { kind: "setMode", id: c.id, mode: "r", label: "Make it read-only" }; }
    }
    if (review(c).sensitive && !(c.id === "net.fetch" || c.id === "host.fs")) wideWarn.push(`${c.id} is a sensitive permission: ${review(c).sentence.toLowerCase()}.`);
  }
  add("caps.wide", "No permission is wider than it needs", wideFail, wideWarn, "Hosts and folders are named, and nothing sensitive is asked for.", wideFix);

  const noReason = i.capabilities.filter((c) => !c.reason.trim());
  add("caps.reasons", "Every permission says why", noReason.map((c) => `${c.id} has no reason. The person reads it at install.`), [], "Each permission has a reason a person can read.");

  // ---- actions
  const unclassified = actions.filter((a) => !(SIDE_EFFECTS as readonly string[]).includes(a?.sideEffect));
  add("actions.side-effect", "Every action says what it changes",
    unclassified.map((a) => `${a?.id ?? "An action"} has no sideEffect. Say none, local, external or destructive, so the agent knows when to ask first.`), [],
    actions.length ? `All ${actions.length} actions are classified.` : "There are no actions.");

  // ---- widgets
  const handlers = workerHandlers(i.worker);
  const wFail: string[] = [], wWarn: string[] = [];
  for (const w of widgets as WidgetDef[]) {
    const a = actions.find((x) => x?.id === w.action);
    if (!a) wFail.push(`The widget ${w.id} names ${w.action}, which is not one of the app's actions.`);
    else if (a.sideEffect !== "none") wFail.push(`${w.action} feeds the widget ${w.id}, so its sideEffect must be none.`);
    if (a && !i.made && !handlers.includes(w.action)) wFail.push(`The widget ${w.id} has no handler: the worker does not answer ${w.action}.`);
    else if (a && !i.made && !/\bkind\s*:/.test(handlerBody(i.worker, w.action))) wWarn.push(`The handler for ${w.action} does not return a kind, so the Dashboard cannot draw the widget ${w.id}.`);
    for (const d of checkWidgetDef(w)) (d.severity === "error" ? wFail : wWarn).push(`Widget ${w.id}: ${d.message}`);
  }
  add("widgets.parity", "Every widget has a handler that returns widget data", wFail, wWarn, widgets.length ? `${widgets.length === 1 ? "The widget has" : `All ${widgets.length} widgets have`} a handler and a valid preview.` : "There are no widgets.");

  const declared = actions.filter((a) => a?.handler === "worker").map((a) => String(a.id));
  const known = new Set([...declared, ...(i.knownActions ?? [])]);
  add("handlers.parity", "The worker and the manifest agree",
    declared.filter((id) => !handlers.includes(id)).map((id) => `The manifest has ${id}, but the worker has no handler for it.`),
    handlers.filter((id) => !known.has(id)).map((id) => `The worker handles ${id}, which the manifest does not declare. Nothing can call it.`),
    "Every declared action has a handler.");

  // ---- styles
  const colours = hasView ? hardcodedColors(i.styles) : [];
  add("styles.tokens", "Colours come from the kit", [], colours.map((c) => `Line ${c.line}: ${c.property} uses ${c.value}. Use a token like var(--ink).`), hasView ? "The stylesheet writes no colour of its own." : "There is no view to style.");

  const lost = checks.reduce((n, c) => n + WEIGHT[c.id] * (c.status === "fail" ? 1 : c.status === "warn" ? 0.5 : 0), 0);
  const score = Math.max(0, Math.round(100 - lost));
  return { score, label: score >= 90 ? "Ready" : score >= 70 ? "Nearly ready" : "Needs work", checks };
}

/** The readiness of a draft as it would be exported. */
export function readiness(d: Draft): Readiness {
  // Its own files are the template's it started from: they are not in the app.
  if (d.app) return checkReadiness({ manifest: draftToManifest(d), capabilities: appCapabilities(d.app), worker: "", view: d.app.html, styles: "", made: true });
  const b = blueprint(d.blueprint);
  const every = partsOf({ ...d, surfaces: [...b.offers] }).flatMap((p) => (p.actions ?? []) as { id: string }[]).map((a) => a.id);
  return checkReadiness({ manifest: draftToManifest(d), capabilities: d.capabilities, worker: d.files.worker, view: d.files.view, styles: d.files.styles, knownActions: every });
}
