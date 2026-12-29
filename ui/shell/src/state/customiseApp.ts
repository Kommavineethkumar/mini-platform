// Pure helpers for customising an installed Builder app (`builder-source.json`) into any workspace's Builder.
// No DOM, no signals, no host calls.
import type { Context, ContextsTree } from "@mini/types";
import type { CarryPlace } from "./carryApp";
import { MAX_PAGE } from "./carryApp";
import { orderedWorkspaces } from "./workspaceStepModel";

export const BUILDER_SOURCE_FORMAT = "mini.builder.source";
const MAX_HEADER = 64 * 1024;
const APP_ID = /^[a-z0-9.-]{3,100}$/;

export interface InstalledBuilderSource {
  format: typeof BUILDER_SOURCE_FORMAT;
  version: 1;
  appId: string;
  appVersion: string;
  name: string;
  about: string;
  icon?: Record<string, unknown>;
  /** The tour its maker wrote. Builder reads it again before it keeps it. */
  tour?: Record<string, unknown>;
  header: Record<string, unknown>;
  html: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const sizeOf = (v: unknown): number => { try { return JSON.stringify(v)?.length ?? Infinity; } catch { return Infinity; } };

/** Validates `source` returned by `GET /api/v1/apps/{id}/source`; returns null when malformed or oversized. */
export function parseInstalledSource(raw: unknown): InstalledBuilderSource | null {
  if (!isRecord(raw)) return null;
  if (raw.format !== BUILDER_SOURCE_FORMAT || raw.version !== 1) return null;
  const appId = typeof raw.appId === "string" && APP_ID.test(raw.appId) ? raw.appId : "";
  const html = typeof raw.html === "string" ? raw.html : "";
  if (!appId || !html.trim() || html.length > MAX_PAGE || !isRecord(raw.header) || sizeOf(raw.header) > MAX_HEADER) return null;
  const appVersion = typeof raw.appVersion === "string" && /^\d+\.\d+\.\d+/.test(raw.appVersion) ? raw.appVersion.slice(0, 40) : "0.1.0";
  const name = text(raw.name, 80) || text(raw.header.name, 80) || "Untitled app";
  const about = text(raw.about, 400) || text(raw.header.description, 400);
  const icon = isRecord(raw.icon) && sizeOf(raw.icon) <= 500 ? raw.icon : undefined;
  const tour = isRecord(raw.tour) && sizeOf(raw.tour) <= 8000 ? raw.tour : undefined;
  return {
    format: BUILDER_SOURCE_FORMAT,
    version: 1,
    appId,
    appVersion,
    name,
    about,
    ...(icon ? { icon } : {}),
    ...(tour ? { tour } : {}),
    header: raw.header,
    html,
  };
}

/**
 * Every workspace where the person can customise the app (Personal and Team workspaces alike).
 * Falls back to the active context when the workspace tree has not loaded yet.
 */
export function customisePlaces(tree: ContextsTree | null | undefined, current?: Context | null): CarryPlace[] {
  const listed = orderedWorkspaces(tree).map(({ context, label }) => {
    const org = context.org ? tree?.accounts.find((a) => a.id === context.account)?.orgs.find((o) => o.id === context.org) : undefined;
    return { context, name: label.trim() || "Workspace", whose: context.org ? org?.name || "Team" : "Personal", team: Boolean(context.org) };
  });
  if (listed.length > 0) return listed;
  if (current?.workspace) {
    return [{ context: current, name: current.org ? "Team workspace" : "Personal", whose: current.org ? "Team" : "Personal", team: Boolean(current.org) }];
  }
  return [];
}

/** Whether version `a` comes before `b`. Builder numbers its versions with three plain numbers. */
export function olderThan(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(/[.+-]/, 3).map((n) => Number.parseInt(n, 10) || 0));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
}

/**
 * Converts an installed `builder-source.json` into input accepted by `builder.app.take.v1`. `same`: not a copy, the very app, for whoever
 * looks after it now. `teamKey` is what its shared records are kept under, so that the next version opens the same ones.
 */
export function sourceToTakeInput(source: InstalledBuilderSource, versionSha: string, same?: { teamKey?: unknown }): Record<string, unknown> {
  const appKey = `pkg:${source.appId.replace(/[^A-Za-z0-9_-]/g, "_")}`.slice(0, 100);
  return {
    from: { workspace: "installed", app: appKey, number: 1, version: versionSha },
    name: source.name,
    about: source.about,
    ...(source.icon ? { icon: source.icon } : {}),
    ...(source.tour ? { tour: source.tour } : {}),
    header: source.header,
    html: source.html,
    ...(same ? { same: { id: source.appId, version: source.appVersion, ...(typeof same.teamKey === "string" && same.teamKey ? { teamKey: same.teamKey } : {}) } } : {}),
  };
}

// Minimal SHA-256 fallback (FIPS 180-4) used only when Web Crypto `crypto.subtle` is absent.
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256Fallback(bytes: Uint8Array): string {
  const bitLen = bytes.length * 8;
  const padLen = (((bytes.length + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(padLen - 4, bitLen >>> 0, false);
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Int32Array(64);
  const r = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let i = 0; i < padLen; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = view.getInt32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = r(w[j - 15], 7) ^ r(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = r(w[j - 2], 17) ^ r(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let j = 0; j < 64; j++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[j] + w[j]) | 0;
      const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

/** 64-char lowercase SHA-256 hex digest of UTF-8 text. */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  if (typeof globalThis.crypto?.subtle?.digest === "function") {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return sha256Fallback(bytes);
}
