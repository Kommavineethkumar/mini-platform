// A simulated crowded session room for the scale tests: up to hundreds of people whose presence (cursor, selection,
// live signals) keeps arriving, and hundreds of cards with votes. It speaks just enough of CollabRoom for Session,
// useCollabRoom and the SDK's real liveSession to run on it, and counts what goes through it.
import type { Entry, Item } from "../../src/model";

export interface CrowdPeer {
  id: string; name: string; role: string; session: string; hue: number; at: number;
  cursor?: { x: number; y: number }; selection?: string[]; live?: Record<string, unknown>;
}

type Cb = (e: unknown) => void;

export interface CrowdOptions {
  people: number;
  cards: number;
  votesPerCard?: number;
  self?: { id: string; name: string };
  /** A running live session hosted by the first peer. */
  live?: boolean;
}

const T0 = 1_700_000_000_000;
const LANES = ["ideas", "shortlist", "decided"] as const;

export function crowdEntries(cards: number, votesPerCard = 2, people = 100): Entry<Item>[] {
  const out: Entry<Item>[] = [];
  for (let c = 0; c < cards; c++) {
    const by = { id: `p${c % people}`, name: `Person ${c % people}` };
    out.push({ id: `c${c}`, value: { t: "card", lane: LANES[c % LANES.length] as string, text: `Idea number ${c} from the crowd`, by, at: T0 + c } as Item });
    for (let v = 0; v < votesPerCard; v++) {
      const voter = `p${(c + v + 1) % people}`;
      out.push({ id: `v:c${c}:${voter}`, value: { t: "vote", card: `c${c}`, by: { id: voter, name: `Person ${voter.slice(1)}` }, at: T0 + c + v } as Item });
    }
  }
  return out;
}

export function crowdRoom(o: CrowdOptions) {
  const self = o.self ?? { id: "me", name: "Me" };
  const subs = new Map<string, Set<Cb>>();
  let entries = crowdEntries(o.cards, o.votesPerCard ?? 2, o.people);
  const peers = new Map<string, CrowdPeer>();
  const counts = { presence: 0, change: 0, arrange: 0, presenceReads: 0, setPresence: 0 };
  let arrangement: Record<string, unknown> = o.live
    ? { "mini.live": { v: 1, title: "Crowd", kind: "brainstorm", host: { id: "p0", name: "Person 0" }, startedAt: T0, endedAt: null, timer: null, spotlight: null } }
    : {};
  const emit = (type: string, e: unknown) => { for (const cb of [...(subs.get(type) ?? [])]) cb(e); };
  for (let i = 0; i < o.people; i++) {
    const id = `p${i}`;
    peers.set(`s${i}`, { id, name: `Person ${i}`, role: "member", session: `s${i}`, hue: i % 8, at: T0, cursor: { x: i, y: i } });
  }
  let list: CrowdPeer[] = [...peers.values()];
  const room = {
    scope: { kind: "workspace", key: "team", label: { workspace: "Team" }, role: "member", self, capabilities: { canWrite: true, canArrange: true, canRead: true, isPersonal: false } },
    status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => entries,
    get: (id: string) => entries.find((e) => e.id === id),
    arrangement: () => arrangement,
    arrange: async (patch: Record<string, unknown>) => { arrangement = { ...arrangement, ...patch }; counts.arrange++; emit("arrange", {}); },
    presence: () => { counts.presenceReads++; return list; },
    freshPresence: () => list,
    setPresence: () => { counts.setPresence++; },
    subscribe: (type: string, cb: Cb) => {
      const set = subs.get(type) ?? new Set<Cb>();
      subs.set(type, set);
      set.add(cb);
      return () => { set.delete(cb); };
    },
    close: () => {},
    patch: async () => {}, batch: async () => {}, update: async () => {}, adopt: async () => {},
  };
  return {
    room,
    counts,
    peers: () => list,
    /** One presence message from peer `i`: as the room does it, a fresh list and one event. */
    beat(i: number, change: Partial<CrowdPeer> = {}) {
      const key = `s${i}`;
      const was = peers.get(key);
      if (!was) throw new Error(`No one is ${key}`);
      const peer = { ...was, at: was.at + 1, ...change };
      peers.set(key, peer);
      list = [...peers.values()];
      counts.presence++;
      emit("presence", { peers: list, joined: [], left: [] });
    },
    /** Someone new comes in as peer `i`. */
    join(i: number) {
      const peer: CrowdPeer = { id: `p${i}`, name: `Person ${i}`, role: "member", session: `s${i}`, hue: i % 8, at: T0 };
      peers.set(peer.session, peer);
      list = [...peers.values()];
      counts.presence++;
      emit("presence", { peers: list, joined: [peer], left: [] });
    },
    /** Peer `i` moves their cursor. */
    move(i: number, t: number) { this.beat(i, { cursor: { x: (i * 37 + t * 13) % 1200, y: (i * 17 + t * 7) % 800 } }); },
    /** Peer `i` reacts in the running session. */
    react(i: number, at: number, kind = "agree") {
      const was = peers.get(`s${i}`);
      if (!was) throw new Error(`No one is s${i}`);
      this.beat(i, { live: { ...(was.live ?? {}), "mini.live": { reaction: { kind, at } } } });
    },
    /** A remote write: one card's text changes. */
    edit(c: number, text: string) {
      entries = entries.map((e) => (e.id === `c${c}` ? { ...e, value: { ...(e.value as object), text } as Item } : e));
      counts.change++;
      emit("change", { entries: [], removed: [], origin: "remote" });
    },
  };
}
