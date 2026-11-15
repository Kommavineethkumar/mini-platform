import type { CollabScope, Context, Slot } from "@mini/types";
import { parseCollabScope } from "@mini/types";

/** Everything crossing window.postMessage carries `mini: 1`. */
export const PROTOCOL = 1;

export interface Envelope { mini: 1; type: string; id?: string; re?: string; [k: string]: unknown }

export type Theme = "light" | "dark";

export interface InitInfo {
  hostUrl: string;
  token: string;
  app: { id: string; version: string };
  view: { id: string; instance: string; slot: Slot; params?: unknown };
  context: Context;
  theme: Theme;
  settings: Record<string, unknown>;
  /** Collab scope and the person's role in it. Absent from shells that predate `mini.collab`. */
  collab?: CollabScope;
}

export const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** True for a well-formed bridge envelope. Everything else on the message channel is ignored. */
export function isEnvelope(x: unknown): x is Envelope {
  return isRecord(x) && x.mini === PROTOCOL && typeof x.type === "string" && (x.id === undefined || typeof x.id === "string") && (x.re === undefined || typeof x.re === "string");
}

export const SLOTS: ReadonlySet<string> = new Set(["full-page", "pane", "dock", "sidebar-panel", "topbar-island", "window", "settings-page"]);

/** Validate the shell's `init` message. Returns the typed info or a human-readable problem. */
export function parseInit(m: Envelope): { ok: true; init: InitInfo } | { ok: false; problem: string } {
  const bad = (problem: string) => ({ ok: false as const, problem });
  if (typeof m.hostUrl !== "string" || !/^https?:\/\/[^\s]+$/.test(m.hostUrl)) return bad("init.hostUrl must be an http(s) URL");
  if (typeof m.token !== "string" || m.token.length < 8) return bad("init.token is missing");
  const app = m.app;
  if (!isRecord(app) || typeof app.id !== "string" || typeof app.version !== "string") return bad("init.app must be {id, version}");
  const view = m.view;
  if (!isRecord(view) || typeof view.id !== "string" || typeof view.instance !== "string") return bad("init.view must be {id, instance, slot}");
  if (typeof view.slot !== "string" || !SLOTS.has(view.slot)) return bad(`init.view.slot "${String(view.slot)}" is not a known slot`);
  if (!isRecord(m.context) || typeof m.context.workspace !== "string") return bad("init.context must contain a workspace");
  if (m.theme !== "light" && m.theme !== "dark") return bad('init.theme must be "light" or "dark"');
  const settings = m.settings === undefined ? {} : m.settings;
  if (!isRecord(settings)) return bad("init.settings must be an object");
  let collab: CollabScope | undefined;
  if (m.collab !== undefined) {
    const c = parseCollabScope(m.collab);
    if (!c.ok) return bad(`init.${c.problem}`);
    collab = c.scope;
  }
  return {
    ok: true,
    init: {
      hostUrl: m.hostUrl.replace(/\/+$/, ""),
      token: m.token,
      app: { id: app.id, version: app.version },
      view: { id: view.id, instance: view.instance, slot: view.slot as Slot, params: view.params },
      context: m.context as unknown as Context,
      theme: m.theme,
      settings,
      ...(collab ? { collab } : {}),
    },
  };
}
