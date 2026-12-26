// "Another project…" in the "Send to…" window (Labs: labs.sendplace; docs/CONTRACT.md § 3.8 "To another project"): what may leave the place
// it was sent in, and which apps of the chosen place take it. Pure; frame/sendElsewhere.ts does it. Where it may go is
// state/takeTo.ts's rule for words.
import type { InstalledApp, IntentHandler } from "@mini/types";
import type { PlaceWords } from "./takeStore";
import { fitting, linkKind, sentPreview } from "./intents";
import { placeName } from "./takeTo";
import type { Place } from "./elsewhere";

type Data = Record<string, unknown>;
const bytes = (s: string) => new TextEncoder().encode(s).length;
/** Text of at most `max` bytes, as the host counts them. Nothing for a field that is not there; undefined for one the host would refuse. */
const text = (d: Data, k: string, max: number): Data | undefined => { const v = d[k]; return v === undefined || v === null ? {} : typeof v === "string" && bytes(v) <= max ? { [k]: v } : undefined; };
const when = (d: Data, k: string): Data | undefined => (typeof d[k] === "number" && Number.isFinite(d[k]) ? { [k]: d[k] } : text(d, k, 64));
const all = (...parts: (Data | undefined)[]): Data | null => (parts.includes(undefined) ? null : Object.assign({}, ...parts));
const has = (d: Data, k: string): boolean => typeof d[k] === "string" && !!d[k].trim();

/**
 * What goes to the other place: built again from the words themselves, so nothing else in `data` rides along. A way back, a source, or the
 * id of a session, a task or an item names something of the place it is from: there it would open wrongly, or say too much. Null for what
 * may not go at all: another intent, a link that is not to a website, or data the host would refuse.
 */
export function elsewhereData(intent: string, data: Data): Data | null {
  switch (intent) {
    case "share.text": return has(data, "text") ? all(text(data, "title", 500), text(data, "text", 1024 * 1024)) : null;
    case "share.url": return linkKind(data.url) === "web" ? all(text(data, "title", 500), text(data, "url", 8192), text(data, "excerpt", 20_000)) : null;
    case "create.event": return has(data, "title") ? all(text(data, "title", 500), text(data, "notes", 20_000), when(data, "start"), when(data, "end")) : null;
    default: return null;
  }
}

/**
 * The apps of another place that take it, from the list of its apps: on there, and opening a view that shows everything first. An action
 * is never offered, and the sending app's own is left out, as the host leaves it out in the place it is sent from.
 */
export function handlersThere(apps: readonly InstalledApp[], intent: string, data: Data, from: string): IntentHandler[] {
  const found = apps.flatMap((a) => (!a.enabled || a.id === from || !a.manifest.entry?.ui ? [] : (a.manifest.intents ?? []).flatMap((d): IntentHandler[] =>
    d.intent === intent && d.view && !d.action && a.manifest.views.some((v) => v.id === d.view)
      ? [{ id: `${a.id}/view:${d.view}`, intent, appId: a.id, appName: a.manifest.name, title: d.title, kind: "view", view: d.view, icon: `/api/v1/apps/${a.id}/icon`, ...(d.schemes?.length ? { schemes: d.schemes } : {}) }]
      : [])));
  return fitting(found, data).sort((a, b) => a.appName.localeCompare(b.appName) || a.title.localeCompare(b.title));
}

const LINES = 3;
/** The words of the place chooser for this send. `from` is the sending app, as the "Send to…" window says it. */
export function placeWords(intent: string, data: Data, from: string, stays?: string): PlaceWords {
  const sent = sentPreview(intent, data);
  const lines = [sent.title, sent.address, ...(sent.lines ?? []).map((l) => l.text)].filter((l): l is string => !!l).slice(0, LINES);
  return { title: "Send to another project", goes: `From ${from}`, lines, ...(stays ? { stays: `What is in ${stays} stays in ${stays}.` } : {}), leave: "Back" };
}

const NOUN: Readonly<Record<string, string>> = { "share.url": "links", "create.event": "events" };
export const noAppThere = (intent: string, place: Place): string => `No app in ${placeName(place)} takes ${NOUN[intent] ?? "text"} yet.`;
