// `work.here` v1 (docs/design/trail.md, "Who is there now"): how many other people are working, right now, in a place another
// app keeps (a Creative session, a Canvas board), so Trail can show it on that stop's chip. A frame link (docs/INTEGRATION.md),
// relayed by the shell: the provider answers one call, `here`, from the presence its own frame already holds. It never opens a
// room just to look (that would put the person there), so it knows only the places it has open; everywhere else it answers
// nothing, which the consumer reads as nobody.
//
// The shell binds a consumer to one provider per link id, so each providing app has its own id with the same shape:
// `work.here.canvas` (Canvas) and `work.here.creative` (Creative). Builder has no room, so it only asks.
//
//   // a provider (Creative), only while its own Trail lab is on
//   const served = serveWorkHere(mini.link, "creative", (back) => peopleIn(back.session));
//
//   // a consumer (Builder), only while its trail is on screen
//   const source = workHereSource(mini.link);
//   const here = await source.ask({ from: "creative", back: { session: "s1", title: "Spring launch", kind: "brainstorm" } });
//   source.rest();                            // let the links go while nothing is on screen
//
// What leaves the provider is a count and at most three colours: never a name, an id, a selection, a vote or what anyone is
// doing. The parsers are the boundary (INTEGRATION rule 4): they never throw and drop what cannot be trusted.
import type { LinkConsumer, LinkProvider, LinkStatus, MiniLink } from "./link";
import { LINK_LIMITS } from "./link";

export const WORK_HERE_VERSION = "1.0.0";
export const WORK_HERE_RANGE = "^1.0.0";
/** The link each providing app serves. */
export const WORK_HERE_LINKS = { canvas: "work.here.canvas", creative: "work.here.creative" } as const;
export type WorkHereApp = keyof typeof WORK_HERE_LINKS;
/** The one call a provider answers. */
export const WORK_HERE_CALL = "here";
/** How often a consumer asks while its trail is on screen: the presence heartbeat, so nothing is asked faster than it changes. */
export const WORK_HERE_POLL_MS = 20_000;
/** How long one ask may take, and how long a fresh consumer waits for the shell to say whether a provider is there. */
export const WORK_HERE_TIMEOUT_MS = 2500;
export const WORK_HERE_LIMITS = { hues: 3, hueMax: 7, count: 999 } as const;

/** Who is in a place now, other than the person asking: how many, and the presence hues (0-7) of the first few. */
export interface WorkHere { count: number; hues: number[]; at: number }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const jsonLen = (v: unknown) => { try { return JSON.stringify(v)?.length ?? Infinity; } catch { return Infinity; } };
const isApp = (v: unknown): v is WorkHereApp => v === "canvas" || v === "creative";

/** The call's args, as a provider reads them: `{ back }`, a plain object within the link's size limit. Null otherwise. */
export function parseWorkHereAsk(args: unknown): Record<string, unknown> | null {
  const back = rec(rec(args)?.back);
  return back && jsonLen(back) <= LINK_LIMITS.callArgsChars - 16 ? back : null;
}

/** A provider's answer, as a consumer reads it. Never throws; anything it cannot trust is null (nobody). */
export function parseWorkHere(v: unknown): WorkHere | null {
  const o = rec(v);
  if (!o || typeof o.count !== "number" || !Number.isInteger(o.count) || o.count < 0) return null;
  const count = Math.min(o.count, WORK_HERE_LIMITS.count);
  const hues = (Array.isArray(o.hues) ? o.hues : [])
    .filter((h): h is number => typeof h === "number" && Number.isInteger(h) && h >= 0 && h <= WORK_HERE_LIMITS.hueMax)
    .slice(0, Math.min(WORK_HERE_LIMITS.hues, count));
  const at = typeof o.at === "number" && Number.isFinite(o.at) && o.at >= 0 ? Math.round(o.at) : 0;
  return { count, hues, at };
}

/**
 * The answer for a place from the presence a provider holds (a room's `freshPresence()`, so the same freshness rules): one
 * per person (several windows of one person are one), never the asking person (`self`, the same person on this device),
 * the hues of the first three.
 */
export function workHereOf(peers: readonly { id?: string; session?: string; hue: number }[], self: string | null | undefined, now: number): WorkHere {
  const people = new Map<string, number>();
  for (const p of peers) {
    const id = typeof p.id === "string" ? p.id.trim() : "";
    if (id && id === self) continue;
    const key = id ? `user:${id}` : typeof p.session === "string" && p.session.trim() ? `session:${p.session}` : null;
    if (!key || people.has(key)) continue;
    const hue = Number.isFinite(p.hue) ? Math.trunc(p.hue) : 0;
    people.set(key, ((hue % 8) + 8) % 8);
  }
  const count = Math.min(people.size, WORK_HERE_LIMITS.count);
  return { count, hues: [...people.values()].slice(0, WORK_HERE_LIMITS.hues), at: now };
}

/**
 * Serve `work.here.<app>`: `answer` gets the stop's `back` (read again by the provider's own rules inside `answer`) and returns
 * who is there, or null when this frame does not have that place open. Close the returned provider when the lab goes off.
 */
export function serveWorkHere(link: Pick<MiniLink, "provide">, app: WorkHereApp, answer: (back: Record<string, unknown>) => WorkHere | null): LinkProvider {
  return link.provide(WORK_HERE_LINKS[app], {
    version: WORK_HERE_VERSION,
    onCall: (name, args) => {
      if (name !== WORK_HERE_CALL) return null;
      const back = parseWorkHereAsk(args);
      if (!back) return null;
      try { const out = answer(back); return out ? parseWorkHere(out) : null; } catch { return null; }
    },
  });
}

/** A stop as Trail keeps it; only `from` and `back` are read. */
export interface WorkHereStop { from: string; back?: Record<string, unknown> }

export interface WorkHereSource {
  /** Who is at this stop now; null for nobody, no provider, an error or a timeout. Never throws. */
  ask(stop: WorkHereStop): Promise<WorkHere | null>;
  /** Close the links, until the next ask opens them again. */
  rest(): void;
}

/**
 * The consumer side, for Trail's `useTrailHere`: opens `work.here.<app>` the first time a stop of that app is asked about, waits
 * (at most WORK_HERE_TIMEOUT_MS) for the shell to say whether a provider is there, and asks. `rest` closes every link.
 * `link` is null on a host without links: every answer is then nobody.
 */
export function workHereSource(link: Pick<MiniLink, "consume"> | null | undefined, o: { timeoutMs?: number } = {}): WorkHereSource {
  const timeoutMs = o.timeoutMs ?? WORK_HERE_TIMEOUT_MS;
  const open = new Map<WorkHereApp, { c: LinkConsumer; known: Promise<LinkStatus>; off: () => void }>();
  const consumer = (app: WorkHereApp) => {
    let held = open.get(app);
    if (held || !link) return held;
    const c = link.consume(WORK_HERE_LINKS[app], { range: WORK_HERE_RANGE });
    let off: () => void = () => {};
    // The first `link.status` says whether a provider answered; until then the consumer reads as down.
    const known = new Promise<LinkStatus>((resolve) => {
      const timer = setTimeout(() => resolve(c.status), timeoutMs);
      off = c.on("status", (s) => { clearTimeout(timer); resolve(s); });
    });
    held = { c, known, off: () => off() };
    open.set(app, held);
    return held;
  };
  return {
    async ask(stop) {
      if (!isApp(stop.from) || !stop.back) return null;
      const args = { back: stop.back };
      if (jsonLen(args) > LINK_LIMITS.callArgsChars) return null;
      try {
        const held = consumer(stop.from);
        if (!held) return null;
        await held.known;
        if (held.c.status.state !== "up") return null;
        return parseWorkHere(await held.c.call(WORK_HERE_CALL, args, timeoutMs));
      } catch {
        return null;
      }
    },
    rest() {
      for (const held of open.values()) { held.off(); try { held.c.close(); } catch { /* the bridge is gone */ } }
      open.clear();
    },
  };
}
