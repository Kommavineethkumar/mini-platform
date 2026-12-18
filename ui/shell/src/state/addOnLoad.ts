// Add-on performance warning (Portal flow LIB-15, DECISIONS D32, app-kinds.md § 4.5 "Budget"; Labs: labs.addonperf).
// Add-on frames have no per-window limit. Instead, when three or more are open at once in one host app, the host's settings
// and its Library sheet say how many are running and that each costs memory and processor time, with a link to System
// Monitor and a way to turn one off. Nothing is refused.
//
// The count is the shell's own frame registry (state/liveFrames.ts, mirrored by frame/bridge.ts): a frame counts for a host
// when its app is an add-on (kind `plugin`) whose manifest `extends` that host. Nothing is measured here and nothing is sent:
// the only reads are the installed apps' own manifests from the local host (`GET /apps/{id}`), because the shell's slim app
// rows leave `extends` out. The pure part (hostLoad, addOnWarning, monitorParams) is tested in addOnLoad.test.ts.
import { batch, signal } from "@preact/signals";
import type { ShellApp } from "../api/client";
import { keepPluginCommands, recordPluginCommands } from "./contributions";

/** Three or more add-on frames open at once in one host app show the warning (D32). */
export const ADDON_WARN_AT = 3;

/** One add-on with frames open in a host. */
export interface AddOnFrames { id: string; name: string; frames: number }

/** The add-on frames open in one host app right now, most frames first. */
export interface HostLoad { hostId: string; frames: number; addOns: AddOnFrames[] }

/** An installed app's kind: the host's derived `kind` on the row, else the manifest's own, else an app. */
export const kindOf = (a: Pick<ShellApp, "kind" | "manifest">): string => a.kind ?? a.manifest.kind ?? "app";

/** The host apps an add-on's manifest `extends` (distinct, in order); none for anything that is not a well-formed list. */
export function hostsOfManifest(manifest: unknown): string[] {
  const ext = (manifest as { extends?: unknown } | null | undefined)?.extends;
  if (!Array.isArray(ext)) return [];
  const out: string[] = [];
  for (const e of ext) {
    const app = (e as { app?: unknown } | null)?.app;
    if (typeof app === "string" && app && !out.includes(app)) out.push(app);
  }
  return out;
}

/**
 * The add-on frames open in `hostId`: every live frame (item id → app id) whose app is an add-on that extends the host.
 * `hostsOf` maps an add-on's id to the hosts it extends; `nameOf` gives the name to show. A frame of the host itself, of an
 * app or of an add-on for another host does not count.
 */
export function hostLoad(hostId: string, frames: ReadonlyMap<string, string>, hostsOf: ReadonlyMap<string, readonly string[]>, nameOf: (id: string) => string): HostLoad {
  const per = new Map<string, number>();
  for (const appId of frames.values()) {
    if (appId === hostId || !hostsOf.get(appId)?.includes(hostId)) continue;
    per.set(appId, (per.get(appId) ?? 0) + 1);
  }
  const addOns = [...per].map(([id, n]) => ({ id, name: nameOf(id), frames: n }))
    .sort((a, b) => b.frames - a.frames || a.name.localeCompare(b.name));
  return { hostId, frames: addOns.reduce((n, a) => n + a.frames, 0), addOns };
}

export interface AddOnWarning { count: number; title: string; body: string }

/** The warning's words, or null below three frames. Says how many are running and that each one costs memory and processor time. */
export function addOnWarning(load: HostLoad, hostName: string): AddOnWarning | null {
  const n = load.frames;
  if (n < ADDON_WARN_AT) return null;
  const k = load.addOns.length;
  const title = n === k
    ? `${n} add-ons are running in ${hostName} at once.`
    : `${n} add-on frames from ${k === 1 ? "one add-on" : `${k} add-ons`} are running in ${hostName} at once.`;
  return { count: n, title, body: `Each one uses its own memory and processor time, so ${hostName} may feel slower. Turning one off frees what it uses.` };
}

/** View params for System Monitor's Diagnostics: the host and its add-ons with open frames, ids and names only. */
export function monitorParams(load: HostLoad, hostName: string): { addOns: { host: string; hostName: string; apps: { id: string; name: string }[] } } {
  return { addOns: { host: load.hostId, hostName, apps: load.addOns.map((a) => ({ id: a.id, name: a.name })) } };
}

// ---- which host each installed add-on extends (read from the local host, kept per id and version)

/** Installed add-on id → the hosts its manifest extends. Filled by refreshAddOnHosts. */
export const addOnHosts = signal<ReadonlyMap<string, readonly string[]>>(new Map());
type ManifestRead = { version: string; loaded?: true; pending?: Promise<void>; failedAt?: number };
/** One read record per current installation, even if a removed version is later put back. */
const manifestReads = new Map<string, ManifestRead>();
/** A failed read waits this long before the next apps change tries it again, so a host that is down is not asked on every change. */
export const READ_RETRY_MS = 15_000;
/** Add-on ids whose last read failed and has not been retried yet (the palette just shows them without a contributed name). */
export const addOnReadFailed = signal<ReadonlySet<string>>(new Set());
function setFailed(id: string, on: boolean): void {
  const cur = addOnReadFailed.peek();
  if (cur.has(id) === on) return;
  const next = new Set(cur);
  if (on) next.add(id); else next.delete(id);
  addOnReadFailed.value = next;
}

/**
 * Read `extends` (and the palette commands in `contributes`, state/contributions.ts) of every installed add-on not yet read at
 * its installed version (the slim app rows leave them out), and drop apps that are gone. `load` is the local host's `GET /apps/{id}`. A read that fails leaves that add-on out (and in addOnReadFailed) and is not tried again for READ_RETRY_MS.
 */
export async function refreshAddOnHosts(list: readonly ShellApp[], load: (id: string) => Promise<{ manifest: unknown }>, now: number = Date.now()): Promise<void> {
  const installed = new Map(list.filter((a) => kindOf(a) === "plugin").map((a) => [a.id, a.version]));
  const unchanged = new Set<string>();
  for (const [id, read] of manifestReads) {
    if (installed.has(id) && installed.get(id) === read.version) unchanged.add(id);
    else manifestReads.delete(id);
  }
  batch(() => {
    const cur = addOnHosts.peek();
    if ([...cur.keys()].some((id) => !unchanged.has(id))) addOnHosts.value = new Map([...cur].filter(([id]) => unchanged.has(id)));
    keepPluginCommands(unchanged);
    for (const id of addOnReadFailed.peek()) if (!unchanged.has(id)) setFailed(id, false);
  });
  await Promise.all([...installed].map(([id, version]) => {
    const read: ManifestRead = manifestReads.get(id) ?? { version };
    manifestReads.set(id, read);
    if (read.loaded || (read.failedAt !== undefined && now - read.failedAt < READ_RETRY_MS)) return undefined;
    read.pending ??= load(id).then((full) => {
      // A newer installation or removal owns the cache now, even if the version number later cycles back.
      if (manifestReads.get(id) !== read) return;
      read.failedAt = undefined;
      read.loaded = true;
      batch(() => {
        setFailed(id, false);
        addOnHosts.value = new Map([...addOnHosts.peek(), [id, hostsOfManifest(full.manifest)]]);
        recordPluginCommands(id, full.manifest);
      });
    }, () => {
      if (manifestReads.get(id) !== read) return;
      read.failedAt = now;
      setFailed(id, true);
    }).finally(() => { read.pending = undefined; });
    return read.pending;
  }));
}

/** Tests only. */
export function resetAddOnHostsForTest(): void {
  addOnHosts.value = new Map();
  keepPluginCommands(new Set());
  manifestReads.clear();
  addOnReadFailed.value = new Set();
}
