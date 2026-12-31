// Where a place's styles and its check are kept (docs/design/builder-styles.md): as Builder's settings at the organisation's
// Portal, one set for the organisation, one for the workspace and one for the project, each changed by that place's admins. Somebody
// in a workspace of their own keeps theirs with Builder on this device. Pure over what the host gives (main.tsx).
import type { VibeRule } from "@mini/types/vibe";
import { cannotRead, changeKept } from "../keptValue";
import type { KvLike } from "../persist";
import { isRecord, line } from "../teamText";
import { type HouseStyle, type Level, NO_PLACE, type Place, readPlace } from "./styles";

const APP = "dev.mini.builder";
/** The person's own styles, in Builder's storage. */
export const OWN_KEY = "app-styles";

export interface PlaceHost {
  /** The place on screen: its organisation, and its workspace and project by the ids that the Portal has. Null: the person's own. */
  where(): { account: string; org: string; workspace?: string; project?: string } | null;
  request(method: string, path: string, body?: unknown): Promise<unknown>;
  kv: KvLike;
}

/** One set of settings: whose it is, and whether the person may change it. */
export interface PlaceLevel { level: Level | "own"; can: boolean; place: Place; /** What it has of its own; anything else is taken from above. */ has: { first: boolean; check: boolean } }
export interface PlaceNow { place: Place; /** From the nearest place outwards. One set, with no level, for somebody alone. */ levels: PlaceLevel[]; /** Where the check that counts was set. */ checkFrom?: Level; /** Read from this device: the Portal could not be reached. */ stale?: true; /** The person's own could not be read just now. Nobody changes them then: the list would be saved without them. */ unread?: true }
export interface MyBot { address: string; name: string }

export const ALONE: PlaceNow = { place: NO_PLACE, levels: [{ level: "own", can: true, place: NO_PLACE, has: { first: false, check: false } }] };
const enc = encodeURIComponent;
const LEVELS: readonly Level[] = ["project", "workspace", "org"];

const levelOf = (level: PlaceLevel["level"], can: boolean, values: unknown): PlaceLevel =>
  ({ level, can, place: readPlace(values), has: { first: isRecord(values) && "defaultStyle" in values, check: isRecord(values) && "vibeCheck" in values } });

export async function readHere(host: PlaceHost): Promise<PlaceNow> {
  const at = host.where();
  if (!at) {
    let kept: unknown;
    try { kept = await host.kv.get(OWN_KEY); } catch { return { ...ALONE, levels: [], unread: true }; }
    const own = levelOf("own", true, kept);
    return { place: { ...own.place, check: { mode: "off" } }, levels: [own] };
  }
  const q = new URLSearchParams({ ...(at.workspace ? { workspace: at.workspace } : {}), ...(at.project ? { project: at.project } : {}) }).toString();
  try {
    const c = await host.request("GET", `/api/v1/portal/${enc(at.account)}/orgs/${enc(at.org)}/apps/${APP}/config${q ? `?${q}` : ""}`);
    if (!isRecord(c)) throw new Error("no config");
    const layers = isRecord(c.layers) ? c.layers : {}, can = isRecord(c.can) ? c.can : {}, from = isRecord(c.sources) ? c.sources.vibeCheck : undefined;
    return {
      place: readPlace(c.values),
      levels: LEVELS.filter((l) => isRecord(layers[l])).map((l) => levelOf(l, can[l] === true, layers[l])),
      ...(LEVELS.includes(from as Level) ? { checkFrom: from as Level } : {}),
    };
  } catch {
    // What this device read last (core `org-config`), to make an app in the right style while offline. Nobody changes it then.
    const kept = await host.request("GET", `/api/v1/apps/${APP}/org-config?context=current`).catch(() => null);
    return { place: readPlace(isRecord(kept) ? kept.values : null), levels: [], stale: true };
  }
}

/** What one level keeps. `null` for a part takes it from the place above. */
export interface PlaceChange { styles?: readonly HouseStyle[]; first?: string | null; check?: VibeRule | null }

const kept = ({ id, name, about, look, rules }: HouseStyle) => ({ id, name, ...(about ? { about } : {}), look, rules });

export async function saveHere(host: PlaceHost, level: PlaceLevel["level"], change: PlaceChange): Promise<void> {
  const values = {
    ...(change.styles ? { styles: change.styles.length ? { items: change.styles.map(kept) } : null } : {}),
    ...(change.first !== undefined ? { defaultStyle: change.first } : {}),
    ...(change.check !== undefined ? { vibeCheck: change.check } : {}),
  };
  if (level === "own") {
    await changeKept(host.kv, OWN_KEY, (now) => {
      if (now !== undefined && !isRecord(now)) throw cannotRead("Your styles");
      return Object.fromEntries(Object.entries({ ...now, ...values }).filter(([, v]) => v !== null));
    });
    return;
  }
  const at = host.where(), id = level === "org" ? at?.org : level === "workspace" ? at?.workspace : at?.project;
  if (!at || !id) throw new Error("This place changed. Close this and open it again.");
  await host.request("PUT", `/api/v1/portal/${enc(at.account)}/${level === "org" ? "orgs" : level === "workspace" ? "workspaces" : "projects"}/${enc(id)}/apps/${APP}/config`, { values });
}

/** The person's bots that take work in this workspace, which a check can be given to. */
export async function myBots(host: PlaceHost): Promise<MyBot[]> {
  const at = host.where();
  if (!at) return [];
  const [list, me] = await Promise.all([
    host.request("GET", `/api/v1/portal/${enc(at.account)}/orgs/${enc(at.org)}/bots/members`),
    host.request("GET", `/api/v1/portal/${enc(at.account)}/me`),
  ]);
  const mine = isRecord(me) && isRecord(me.user) ? me.user.id : undefined, rows = isRecord(list) && Array.isArray(list.bots) ? list.bots.filter(isRecord) : [];
  return rows.flatMap((b): MyBot[] => {
    const address = line(b.address, 200), name = line(b.name, 80);
    // It lives in one workspace on its owner's computer.
    if (typeof b.workspaceId === "string" && at.workspace && b.workspaceId !== at.workspace) return [];
    return typeof mine === "string" && address.startsWith(`bot:${mine}/`) && name ? [{ address, name }] : [];
  });
}
