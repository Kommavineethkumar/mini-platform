// Validation of messages that arrive from app iframes (CONTRACT § 5). Pure: callers pass in the expected source.
// Anything that fails validation is dropped silently, an app can never crash the shell with a malformed message.
import type { Slot } from "@mini/types";
import { parseLinkMessage, type LinkIn } from "@mini/sdk/link";
import { parseModeRequest, type TakeoverMode } from "./island";
import { parseMicMessage, type MicMessage } from "./mic";

export type AppMessage =
  | { type: "hello"; id?: string }
  | { type: "setTitle"; title: string; subtitle?: string }
  | { type: "island"; state: string; text: string; progress?: unknown }
  | { type: "openView"; app?: string; view: string; slot?: Slot; params?: unknown }
  | { type: "toast"; text: string; action?: string }
  | { type: "focus" }
  | { type: "requestRect"; id?: string }
  | { type: "occlude"; on: boolean }
  | { type: "contextMenu"; id?: string; items: MenuSpec[]; x?: number; y?: number }
  | { type: "commandResult"; re: string; output?: unknown; error?: { code?: string; message?: string } }
  | { type: "intent.send"; id: string; intent: string; data: Record<string, unknown>; choose: boolean }
  // The Island app (CONTRACT § 5 "Island takeover"). Only that app's frames are acted on: frame/voice/IslandHost.tsx checks the sender.
  | { type: "island.mode"; id?: string; mode: TakeoverMode }
  | { type: "island.dock"; w: number; h: number }
  | { type: "island.act"; op: string; key: string; action?: string }
  | { type: "island.start" }
  // App links (docs/INTEGRATION.md): validated by `@mini/sdk/link`, brokered by state/islandLink.ts.
  | LinkIn
  | { type: "developerMode.ask"; id: string }
  | MicMessage;

export interface MenuSpec { id: string; label: string; icon?: string; danger?: boolean; separator?: boolean; disabled?: boolean }

export const SLOTS: readonly string[] = ["full-page", "pane", "dock", "sidebar-panel", "topbar-island", "window"];
const LIMITS = { title: 200, text: 500, id: 200, items: 30 };
/** Largest intent `data` the shell passes on (serialised JSON); the host checks the shape (CONTRACT § 3.8). */
export const INTENT_DATA_MAX = 3 * 1024 * 1024;
/** The most the Island app may ask for in the band (px). */
export const DOCK_MAX = { w: 560, h: 440 };
const INTENT_NAME = /^[a-z0-9][a-z0-9._-]{1,98}[a-z0-9]$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length <= max ? v : undefined);
const optStr = (v: unknown, max: number): string | undefined | null => (v === undefined ? undefined : str(v, max) ?? null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export interface RawEvent { data: unknown; source: unknown; origin: string }

/**
 * @param expectedSource the iframe's contentWindow
 * @param hostOrigin allowed in addition to the opaque "null" origin of the sandbox
 */
export function parseAppMessage(ev: RawEvent, expectedSource: unknown, hostOrigin?: string): AppMessage | null {
  if (!expectedSource || ev.source !== expectedSource) return null;
  if (ev.origin !== "null" && ev.origin !== hostOrigin) return null;
  const d = ev.data;
  if (!isObj(d) || d.mini !== 1 || typeof d.type !== "string") return null;
  const id = optStr(d.id, LIMITS.id);
  if (id === null) return null;

  switch (d.type) {
    case "hello":
      return { type: "hello", id };
    case "focus":
      return { type: "focus" };
    case "requestRect":
      return { type: "requestRect", id };
    case "occlude": // pop-up room over the app's native pages (CONTRACT § 5)
      return typeof d.on === "boolean" ? { type: "occlude", on: d.on } : null;
    case "setTitle": {
      const title = str(d.title, LIMITS.title);
      const sub = optStr(d.subtitle, LIMITS.title);
      if (title === undefined || sub === null) return null;
      return { type: "setTitle", title, subtitle: sub };
    }
    case "island": {
      const state = str(d.state, 40);
      const text = str(d.text, LIMITS.text) ?? (d.text === undefined ? "" : undefined);
      if (state === undefined || text === undefined) return null;
      return { type: "island", state, text, progress: d.progress };
    }
    case "openView": {
      const view = str(d.view, LIMITS.id);
      const app = optStr(d.app, LIMITS.id);
      if (!view || app === null) return null;
      if (d.slot !== undefined && (typeof d.slot !== "string" || !SLOTS.includes(d.slot))) return null;
      return { type: "openView", app, view, slot: d.slot as Slot | undefined, params: d.params };
    }
    case "toast": {
      const text = str(d.text, LIMITS.text);
      const action = optStr(d.action, 60);
      if (!text || action === null) return null;
      return { type: "toast", text, action };
    }
    case "contextMenu": {
      if (!Array.isArray(d.items) || d.items.length > LIMITS.items) return null;
      const items: MenuSpec[] = [];
      for (const [i, raw] of d.items.entries()) {
        if (!isObj(raw)) return null;
        if (raw.separator === true) { items.push({ id: `sep${i}`, label: "", separator: true }); continue; }
        const label = str(raw.label, 120);
        if (!label) return null;
        items.push({ id: str(raw.id, LIMITS.id) ?? String(i), label, icon: str(raw.icon, 30), danger: raw.danger === true, disabled: raw.disabled === true });
      }
      return { type: "contextMenu", id, items, x: num(d.x), y: num(d.y) };
    }
    case "commandResult": {
      const re = str(d.re, LIMITS.id);
      if (!re) return null;
      const e = isObj(d.error) ? { code: str(d.error.code, 60), message: str(d.error.message, LIMITS.text) } : undefined;
      return { type: "commandResult", re, output: d.output, error: e };
    }
    case "intent.send": { // CONTRACT § 3.8: needs an id (the answer is `intent.result {re}`)
      if (!id || typeof d.intent !== "string" || !INTENT_NAME.test(d.intent) || !d.intent.includes(".") || !isObj(d.data)) return null;
      let size = Infinity;
      try { size = JSON.stringify(d.data).length; } catch { /* cyclic: drop */ }
      if (size > INTENT_DATA_MAX) return null;
      return { type: "intent.send", id, intent: d.intent, data: d.data, choose: d.choose === true };
    }
    case "developerMode.ask": // the Browser's Inspect Element while developer mode is off: the shell asks the person
      return id ? { type: "developerMode.ask", id } : null;
    case "mic.start": case "mic.stop": case "mic.cancel": case "mic.devices":
      return parseMicMessage(d); // needs an id (every answer is addressed to it)
    case "island.mode": {
      const r = parseModeRequest(d);
      return r ? { type: "island.mode", id: r.id, mode: r.mode } : null;
    }
    case "island.dock": { // the size the presenter wants in the band's centre (px, capped)
      const w = num(d.w), h = num(d.h);
      if (w === undefined || h === undefined) return null;
      return { type: "island.dock", w: Math.max(0, Math.min(DOCK_MAX.w, Math.round(w))), h: Math.max(0, Math.min(DOCK_MAX.h, Math.round(h))) };
    }
    case "island.act": {
      const key = str(d.key, 160), op = str(d.op, 20), action = optStr(d.action, 64);
      if (!key || !op || action === null) return null;
      return { type: "island.act", op, key, action };
    }
    case "island.start":
      return { type: "island.start" };
    case "link.hello": case "link.bye": case "link.ping": case "link.publish": case "link.call":
      return parseLinkMessage(d);
    default:
      return null; // includes messages meant for the app (init, theme …) bounced back at us
  }
}
