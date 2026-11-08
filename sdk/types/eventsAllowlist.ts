// The host event allowlist (docs/design/app-kinds.md §§ 7.5, 9.1; AK11 and AK18): the one registry of host events that third-party
// code may subscribe to, with a payload schema and a privacy note for each. Pure functions, no imports.
//
// Mirror of crates/mini-contract/src/events_allowlist.rs: same entries, same messages. Both run the one shared fixture,
// sdk/js/contract/events-allowlist.cases.json. Change the Rust side, this file and the fixture together.
//
// Used by `background.triggers[].on = "event:<type>"` (AK11) and `topbar.activities[].triggers[].on = "event:<type>"` (AK18).
// An event outside this list fails install (`checkEventType`). At run time `fromHostEvent` keeps only the declared fields, and an
// `own-app` event reaches only the app it is about.

export const EVENT_PREFIX = "event:";

export type EventScope = "own-app" | "host";
export type EventPrivacy = "none" | "presence" | "activity";
export type EventFieldType = "string" | "number" | "boolean" | "object" | "array";

export interface EventField { name: string; type: EventFieldType; optional: boolean; maxBytes: number; note: string }
export interface EventSpec {
  /** What a manifest writes after `event:`. */
  id: string;
  scope: EventScope;
  fields: readonly EventField[];
  privacy: EventPrivacy;
  /** Why this is safe to give to third-party code. */
  privacyNote: string;
  /** Plain words for the install review ("Wakes up when ..."); empty when the event needs no review line. */
  review: string;
  /** The raw host event this comes from. */
  source: string;
  /** Does the host emit it today? `false`: reserved. */
  emitted: boolean;
}

const f = (name: string, type: EventFieldType, optional: boolean, maxBytes: number, note: string): EventField => ({ name, type, optional, maxBytes, note });

export const EVENT_REGISTRY: readonly EventSpec[] = [
  {
    id: "app.event", scope: "own-app", privacy: "none", review: "", source: "app.event", emitted: true,
    privacyNote: "The app told itself; it is delivered only back to the app that emitted it (POST /api/v1/app-events).",
    fields: [f("name", "string", false, 64, "A name the app chose for what happened, up to 64 characters."), f("data", "object", true, 4096, "Whatever small object the app attached, up to 4 KB.")],
  },
  {
    id: "schedule.fired", scope: "own-app", privacy: "none", review: "", source: "schedule.fired", emitted: true,
    privacyNote: "About the app's own routines only.",
    fields: [f("id", "string", false, 64, "The id of the app's own schedule."), f("status", "string", false, 16, "ok, pending, denied or error."), f("at", "number", false, 32, "When it was due, unix ms.")],
  },
  {
    id: "schedule.paused", scope: "own-app", privacy: "none", review: "", source: "schedule.paused", emitted: true,
    privacyNote: "About the app's own routines only.",
    fields: [f("id", "string", false, 64, "The id of the app's own schedule."), f("reason", "string", false, 300, "Why the host switched it off."), f("failures", "number", true, 32, "Failed runs in a row.")],
  },
  {
    id: "service.exited", scope: "own-app", privacy: "none", review: "", source: "service.exited", emitted: true,
    privacyNote: "About the app's own helpers only.",
    fields: [f("id", "string", false, 64, "The id of the app's own helper."), f("code", "number", true, 32, "Exit code."), f("signal", "string", true, 32, "Signal name, if it was killed."), f("expected", "boolean", false, 8, "False when it was not asked to stop (a crash).")],
  },
  {
    id: "fs.changed", scope: "own-app", privacy: "none", review: "", source: "fs.changed", emitted: true,
    privacyNote: "Only for a watch the app started inside a folder the person granted it; names come from that folder.",
    fields: [f("watchId", "string", false, 64, "The id host.fs/watch returned."), f("path", "string", false, 1024, "The path the app asked to watch, as the app wrote it."), f("changes", "array", false, 4096, "Entries {name?, kind}: created, modified or removed.")],
  },
  {
    id: "sidebar.changed", scope: "own-app", privacy: "none", review: "", source: "sidebar.changed", emitted: true,
    privacyNote: "Says that the app's own sidebar entries changed, nothing else.",
    fields: [f("workspace", "string", false, 128, "The workspace whose entries changed.")],
  },
  {
    id: "session.unlocked", scope: "host", privacy: "presence", review: "when you unlock Mini", source: "dataProtection.changed", emitted: true,
    privacyNote: "Tells code that the person has just unlocked Mini (so they are at the computer). No account, workspace or content.",
    fields: [f("at", "number", false, 32, "When Mini's data was unlocked, unix ms.")],
  },
  {
    id: "network.online", scope: "host", privacy: "presence", review: "when the computer goes back online", source: "network.online", emitted: false,
    privacyNote: "Tells code that the computer got a connection back. No address, network name or place.",
    fields: [f("at", "number", false, 32, "When the connection came back, unix ms.")],
  },
  {
    id: "download.finished", scope: "host", privacy: "activity", review: "when a download finishes", source: "download.finished", emitted: false,
    privacyNote: "Tells code that a download ended. Never the file name, the address or the page it came from.",
    fields: [f("ok", "boolean", false, 8, "Whether it finished or failed."), f("bytes", "number", true, 32, "Size in bytes.")],
  },
];

export const eventSpec = (id: string): EventSpec | undefined => EVENT_REGISTRY.find((e) => e.id === id);
export const isAllowedEvent = (id: string): boolean => eventSpec(id) !== undefined;
/** `event:app.event` -> `app.event`; `undefined` when `on` is not an event trigger. */
export const eventTriggerType = (on: string): string | undefined => (on.startsWith(EVENT_PREFIX) ? on.slice(EVENT_PREFIX.length) : undefined);

/** The install check for one event type; `undefined` when fine, else the sentence (it names `path`). */
export function checkEventType(path: string, id: string): string | undefined {
  if (isAllowedEvent(id)) return undefined;
  return `${path}: \`${id}\` is not an event third-party code may listen to. Allowed events: ${EVENT_REGISTRY.map((e) => e.id).join(", ")}.`;
}

/** The check for a trigger's whole `on` value; `undefined` when it is not an event trigger or the event is allowed. */
export function checkEventOn(path: string, on: string): string | undefined {
  const t = eventTriggerType(on);
  return t === undefined ? undefined : checkEventType(path, t);
}

/** A host event as it travels on the wire: `{type, at, appId?, ...payload}`. */
export interface WireEvent { type: string; at: number; appId?: string; [k: string]: unknown }
export interface IncomingEvent { spec: EventSpec; about?: string; payload: Record<string, unknown>; at: number }

const accepts = (t: EventFieldType, v: unknown): boolean => {
  switch (t) {
    case "string": return typeof v === "string";
    case "number": return typeof v === "number" && Number.isFinite(v);
    case "boolean": return typeof v === "boolean";
    case "object": return typeof v === "object" && v !== null && !Array.isArray(v);
    case "array": return Array.isArray(v);
  }
};
// UTF-8 length of the JSON text, as the Rust side measures `to_string().len()`.
const jsonBytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

function project(spec: EventSpec, src: Record<string, unknown>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const fld of spec.fields) {
    const v = src[fld.name];
    if (v !== undefined && v !== null && accepts(fld.type, v) && jsonBytes(v) <= fld.maxBytes) out[fld.name] = v;
    else if (!fld.optional) return undefined;
  }
  return out;
}

/** Look at one raw host event. `undefined` when it is not on the allowlist (or lacks a required field). */
export function fromHostEvent(ev: WireEvent): IncomingEvent | undefined {
  let spec: EventSpec | undefined;
  let about: string | undefined;
  let src: Record<string, unknown>;
  if (ev.type === "dataProtection.changed") {
    if (ev.state !== "ready") return undefined;
    spec = eventSpec("session.unlocked");
    src = { at: ev.at };
  } else {
    spec = EVENT_REGISTRY.find((e) => e.source === ev.type);
    about = typeof ev.appId === "string" ? ev.appId : undefined;
    src = { ...ev }; // `at` is the emit time, or the payload's own `at` where the event has one (schedule.fired)
  }
  if (!spec) return undefined;
  if (spec.scope === "own-app" && about === undefined) return undefined;
  const payload = project(spec, src);
  return payload ? { spec, about, payload, at: ev.at } : undefined;
}

/** The payload for `appId`, or `undefined` when that app may not see this event. */
export function payloadForApp(i: IncomingEvent, appId: string): Record<string, unknown> | undefined {
  if (i.spec.scope === "host") return i.payload;
  return i.about === appId ? i.payload : undefined;
}

/** JSON Schema of one event's payload. */
export function eventPayloadSchema(spec: EventSpec): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const fld of spec.fields) properties[fld.name] = { type: fld.type, description: fld.note };
  return { type: "object", properties, required: spec.fields.filter((x) => !x.optional).map((x) => x.name), additionalProperties: false };
}
