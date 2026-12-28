// Editable source bundled inside a Builder `.minipkg` (`builder-source.json`), so anyone who installs a shared app
// (from a team's catalogue or a `.minipkg` file) can customise their own copy in Builder — in their personal workspace
// or as a new Mini app — without exposing the maker's chat history, earlier versions, or private records.
// Pure: no DOM, no storage, no host calls.
import { appColour, faceOf, reviveIcon, type IconChoice } from "./appIcon";
import type { AppHeader } from "./app/format";
import { reviveHeader } from "./app/history";
import { deriveCaps } from "./app/permissions";
import { callsAsNow } from "./app/siteCalls";
import { reviveTour, type Tour } from "./app/tour";
import type { AppDraft, Draft } from "./types";

export const BUILDER_SOURCE_FILE = "builder-source.json";
export const BUILDER_SOURCE_FORMAT = "mini.builder.source";
export const BUILDER_SOURCE_VERSION = 1;
/** Matches the host's cap on `GET /api/v1/apps/{id}/source`. */
export const MAX_BUILDER_SOURCE_BYTES = 256 * 1024;

export interface BuilderSource {
  format: typeof BUILDER_SOURCE_FORMAT;
  version: typeof BUILDER_SOURCE_VERSION;
  appId: string;
  appVersion: string;
  name: string;
  about: string;
  icon?: IconChoice;
  /** The maker's tour for new people, for a copy to begin with. */
  tour?: Tour;
  header: AppHeader;
  html: string;
}

const enc = new TextEncoder();
const oneLine = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/**
 * Builds the clean `builder-source.json` payload for a vibe-coded Builder app.
 * `page` must already be sanitized (`sanitize(app.html).html`) and must be captured BEFORE runtime injection or
 * `withoutCalls(withoutWeb(page))` stripping, so customising a copy keeps every table, style, web data and site call.
 */
export function builderSourceOf(draft: Draft, app: AppDraft, page: string): BuilderSource {
  const face = faceOf(draft);
  const icon: IconChoice = { ...draft.icon, ...(!face.drawn && !draft.icon?.colour && !appColour(page) ? { colour: face.colour } : {}) };
  const name = oneLine(draft.name || app.header.name, 80) || "Untitled app";
  const about = oneLine(app.header.description || draft.description, 400);
  return {
    format: BUILDER_SOURCE_FORMAT,
    version: BUILDER_SOURCE_VERSION,
    appId: draft.id,
    appVersion: draft.version,
    name,
    about,
    ...(Object.keys(icon).length ? { icon } : {}),
    ...(draft.tour ? { tour: draft.tour } : {}),
    header: {
      ...app.header,
      name: oneLine(app.header.name || name, 80) || name,
      description: oneLine(app.header.description || about, 400),
      icon: oneLine(app.header.icon, 40),
      permissions: deriveCaps(page, [], []).caps,
    },
    html: callsAsNow(page),
  };
}

/** Serializes the source payload, or returns `undefined` if it exceeds the byte limit so packing never fails. */
export function builderSourceJson(draft: Draft, app: AppDraft, page: string): string | undefined {
  const text = JSON.stringify(builderSourceOf(draft, app, page));
  return enc.encode(text).length <= MAX_BUILDER_SOURCE_BYTES ? text : undefined;
}

/** Validates a parsed `builder-source.json` value; returns `undefined` when missing required fields or wrong version. */
export function parseBuilderSource(raw: unknown): BuilderSource | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (r.format !== BUILDER_SOURCE_FORMAT || r.version !== BUILDER_SOURCE_VERSION) return undefined;
  const appId = typeof r.appId === "string" && /^[a-z0-9.-]{3,100}$/.test(r.appId) ? r.appId : "";
  const appVersion = typeof r.appVersion === "string" && /^\d+\.\d+\.\d+/.test(r.appVersion) ? r.appVersion.slice(0, 40) : "0.1.0";
  const header = reviveHeader(r.header);
  const html = typeof r.html === "string" ? r.html : "";
  if (!appId || !header || !html.trim() || enc.encode(html).length > MAX_BUILDER_SOURCE_BYTES) return undefined;
  const name = oneLine(r.name, 80) || oneLine(header.name, 80) || "Untitled app";
  const about = oneLine(r.about, 400);
  const icon = reviveIcon(r.icon), tour = reviveTour(r.tour);
  return {
    format: BUILDER_SOURCE_FORMAT,
    version: BUILDER_SOURCE_VERSION,
    appId,
    appVersion,
    name,
    about,
    ...(icon ? { icon } : {}),
    ...(tour ? { tour } : {}),
    header,
    html,
  };
}
