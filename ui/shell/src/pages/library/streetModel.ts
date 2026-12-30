// A street, not a store (labs.street; portal.html "A street, not a store"): Library › Apps as a street of small shopfronts.
// Pure: no preact, no I/O. It only sorts the catalogue the Library already loaded into places and says, in words, what each
// place means. Your organisation's approved listings are the high street, each with a plaque naming who approved it and for
// where; everything else stands in its maker's lane (grouped by publisher, and by where it comes from, so a portal listing
// that calls its publisher "Mini" never joins Mini's own built-in lane). A version the portal operator blocked is a boarded-up
// shop that says so. The portal sends only that it was blocked and when, never who or why, so the shop says to ask an admin.
//
// Nothing here approves, installs or asks for anything: a shop's door adds an app only through the Library's own Install (the
// install review), and what the catalogue does not list stays out of reach, as it is today.
import { capabilityInfo, type ContextsTree } from "@mini/types";
import { hereWords } from "../common/hereWords";
import { orgName, projectName, workspaceName } from "../common/scopes";
import { askedCapabilities, catalogKey, type RichEntry } from "./logic";

/** How Library › Apps shows the catalogue with the lab on: the street, or the usual grid. Kept on this device. */
export type StreetView = "street" | "list";
export const STREET_VIEW_KEY = "mini.street.view";

type Store = Pick<Storage, "getItem" | "setItem">;
const local = (): Store | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

/** The view last chosen on this device; the street until the person picks Plain list. */
export function readStreetView(store: Store | undefined = local()): StreetView {
  try { return store?.getItem(STREET_VIEW_KEY) === "list" ? "list" : "street"; } catch { return "street"; }
}
/** Remember the choice on this device; when storage is refused it holds for this visit only. */
export function saveStreetView(v: StreetView, store: Store | undefined = local()): void {
  try { store?.setItem(STREET_VIEW_KEY, v); } catch { /* kept for this visit */ }
}

/** Open for business, boarded up (the version here was blocked), or closed for now (the organisation rolled it back). */
export type ShopState = "open" | "boarded" | "closed";

export interface TouchLine { title: string; sentence: string; sensitive: boolean }

export interface Shop {
  key: string;
  entry: RichEntry;
  name: string;
  /** The publisher as the listing names it. */
  maker: string;
  /** On the high street: listed for you by one of your organisations. */
  high: boolean;
  /** The brass plaque on a high-street shop: who approved it, and for where. */
  plaque?: string;
  state: ShopState;
  /** The lamp in the window, in words. */
  lamp: string;
  /** For a boarded or closed shop: why, as far as Mini knows. */
  why?: string;
  /** Where this shop stands, in one line, for the door ("Comes with Mini", "Listed for you only"). */
  where: string;
  /** What it can touch, from the listing. Null when the listing does not say (the install review lists it before anything is allowed). */
  touch: TouchLine[] | null;
  /** Its door has Add: not installed and not boarded up. Add only opens the Library's usual install review. */
  canAdd: boolean;
  installed: boolean;
  update: boolean;
}

export interface Lane {
  key: string;
  maker: string;
  /** Where the shops in this lane come from. */
  from: string;
  shops: Shop[];
}

export interface Street {
  /** "Acme high street" with one organisation, otherwise "Your high street". */
  title: string;
  high: Shop[];
  lanes: Lane[];
  /** Every shop in walking order: the high street, then each lane from the first. Arrow keys follow this. */
  order: Shop[];
}

/** Names come from a catalogue or a portal this shell does not control: shown as text only, and never longer than a shopfront can hold. */
const NAME_MAX = 60;
export const clip = (s: string, max = NAME_MAX): string => { const cs = [...s]; return cs.length > max ? `${cs.slice(0, max - 1).join("")}…` : s; };

const ORG_SCOPES = new Set(["org", "workspace", "project"]);
/** Listed for you by one of your organisations, from a connected portal. */
export const onHighStreet = (e: Pick<RichEntry, "source" | "scopeKind">): boolean => e.source.startsWith("portal:") && ORG_SCOPES.has(e.scopeKind);

/** The plaque: who approved it and for where. A name the contexts tree does not know reads as "your organisation". */
export function plaqueOf(e: RichEntry, tree: ContextsTree | undefined): string {
  const required = e.availability === "required";
  if (e.scopeKind === "workspace") {
    const ws = clip(workspaceName(tree, e.scopeId) ?? "") || undefined;
    return required ? `Required for ${ws ?? "your workspace"}` : `Approved for ${ws ?? "your workspace"}`;
  }
  if (e.scopeKind === "project") {
    const p = clip(projectName(tree, e.scopeId) ?? "") || undefined;
    return required ? `Required for ${p ?? "your project"}` : `Approved for ${p ?? "your project"}`;
  }
  const o = clip(orgName(tree, e.scopeId) ?? "") || "your organisation";
  return required ? `Required by ${o}` : `Approved by ${o}`;
}

const day = (at: number | null | undefined) => (at ? ` on ${new Date(at).toLocaleDateString()}` : "");

/** Boarded up, closed for now, or open, with the reason in words. Only what the catalogue says: who blocked a version and why are never sent. */
export function shopState(e: RichEntry): { state: ShopState; why?: string } {
  if (e.blocked) {
    const kept = e.installed ? " Your copy keeps working, but it can’t be reinstalled or updated to this version." : " It can’t be installed.";
    return { state: "boarded", why: `Version ${clip(e.blocked.version, 40)} was blocked by your portal’s operator${day(e.blocked.blockedAt)}.${kept} The portal doesn’t say why: ask your admin.` };
  }
  const r = e.rollout;
  if (e.installed && r?.rollBack && r.stage === "rolledBack" && r.fromVersion) {
    return { state: "closed", why: `${r.toVersion ? `Your organisation rolled ${r.toVersion} back` : "Your organisation rolled this app back"}. You can stay on ${r.fromVersion} until an admin allows it again.` };
  }
  return { state: "open" };
}

function lampOf(e: RichEntry, state: ShopState): string {
  if (state === "boarded") return "Boarded up";
  if (state === "closed") return "Closed for now";
  if (e.updateAvailable) return "Update waiting";
  if (e.installed) return "You have this";
  return "Not installed";
}

type LaneKind = "builtin" | "public" | "private";
const laneKind = (e: RichEntry): LaneKind => (e.source === "local" ? "builtin" : e.scopeKind === "user" ? "private" : "public");
const LANE_FROM: Record<LaneKind, string> = { builtin: "Comes with Mini", public: "Listed on a connected portal", private: "Listed for you only" };

export function touchOf(e: RichEntry): TouchLine[] | null {
  // The host's own catalogue keeps the list inside the manifest, so a shop from there says it too.
  const asks = askedCapabilities(e);
  if (!asks) return null;
  return asks.map((c) => { const i = capabilityInfo(c.id, c); return { title: i.title, sentence: hereWords(i.sentence), sensitive: i.sensitive }; });
}

export function shopOf(e: RichEntry, tree: ContextsTree | undefined): Shop {
  const high = onHighStreet(e);
  const { state, why } = shopState(e);
  return {
    key: catalogKey(e), entry: e, name: clip(e.name), maker: clip(e.publisher || "An unnamed maker"), high,
    plaque: high ? plaqueOf(e, tree) : undefined,
    state, lamp: lampOf(e, state), why,
    where: high ? `On your high street: ${plaqueOf(e, tree).replace(/^\w/, (c) => c.toLowerCase())}.` : `${LANE_FROM[laneKind(e)]}, in ${clip(e.publisher || "its maker")}’s lane.`,
    touch: touchOf(e),
    canAdd: !e.installed && state !== "boarded",
    installed: e.installed, update: e.updateAvailable && state !== "boarded",
  };
}

const byName = (a: Shop, b: Shop) => a.name.localeCompare(b.name);
const LANE_RANK: Record<LaneKind, number> = { builtin: 0, public: 1, private: 2 };

/** Lay the catalogue out as a street. Entries keep their own data; only their places are worked out here. */
export function buildStreet(entries: readonly RichEntry[], tree: ContextsTree | undefined): Street {
  const high: Shop[] = [];
  const lanes = new Map<string, Lane & { rank: number }>();
  for (const e of entries) {
    const shop = shopOf(e, tree);
    if (shop.high) { high.push(shop); continue; }
    const kind = laneKind(e);
    const key = `${kind}:${shop.maker.toLowerCase()}`;
    const lane = lanes.get(key) ?? { key, maker: shop.maker, from: LANE_FROM[kind], shops: [], rank: LANE_RANK[kind] };
    lane.shops.push(shop);
    lanes.set(key, lane);
  }
  high.sort(byName);
  const laneList = [...lanes.values()].sort((a, b) => a.rank - b.rank || a.maker.localeCompare(b.maker))
    .map(({ rank: _rank, ...l }) => ({ ...l, shops: l.shops.sort(byName) }));
  const orgIds = new Set(high.filter((s) => s.entry.scopeKind === "org").map((s) => s.entry.scopeId));
  const oneOrg = orgIds.size === 1 && high.every((s) => s.entry.scopeKind === "org") ? orgName(tree, [...orgIds][0]) : undefined;
  return {
    title: oneOrg ? `${oneOrg} high street` : "Your high street",
    high, lanes: laneList, order: [...high, ...laneList.flatMap((l) => l.shops)],
  };
}

/** Walking the street with the keyboard: where focus goes from shop `at` of `count` on `key`, or null when the key is not a step. */
export function step(at: number, count: number, key: string, rtl = false): number | null {
  if (count <= 0) return null;
  // In a right-to-left page the row runs the other way, so Left is the next shop.
  const flip: Record<string, string> = { ArrowLeft: "ArrowRight", ArrowRight: "ArrowLeft" };
  const sideways = rtl ? flip[key] : undefined;
  switch (sideways ?? key) {
    case "ArrowRight": case "ArrowDown": return Math.min(count - 1, at + 1);
    case "ArrowLeft": case "ArrowUp": return Math.max(0, at - 1);
    case "Home": return 0;
    case "End": return count - 1;
    default: return null;
  }
}
