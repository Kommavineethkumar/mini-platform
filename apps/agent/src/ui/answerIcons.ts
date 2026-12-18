// Site icons next to links in an answer. The icons come only from the Browser's own cache of sites the person has opened in normal
// tabs, through its read-only action `browser.icons.v1`: nothing is fetched from the internet, so showing an answer sends nothing
// to any site. Without that action, or on any failure, a link looks as it always did. Nothing here is written to storage.
import { useEffect, useReducer, useRef } from "preact/hooks";

const BROWSER_APP = "dev.mini.browser";
/** Links that appear together are asked for together, so a long answer makes one call and not one per link. */
const BATCH_MS = 150;
const BATCH_MAX = 20;
const KNOWN_MAX = 200;
/** A site with no icon is asked about again after this long, so an icon the Browser learns later turns up. */
const MISS_MS = 5 * 60_000;
/** After a failed call those sites are left alone for this long. */
const FAILED_MS = 60_000;
/** After the host answered that the call needs a person's OK (or refused it), the sites are left alone this long, so a link never raises a request again and again. */
const REFUSED_MS = 30 * 60_000;
/** Same shape and size test as the Browser's own icons (not imported across apps). */
const MAX_ICON = 8 * 1024;
const IMAGE_DATA_URL = /^data:image\/(png|jpeg|svg\+xml|x-icon|vnd\.microsoft\.icon|webp|gif)[;,]/i;
const PATH_SHOWN = 24;

const validIcon = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_ICON && IMAGE_DATA_URL.test(v);

/** The Browser's icon action, when it is installed and only reads: any app can declare an id of that shape, so the owner is checked. */
export function iconSourceOf(actions: readonly { id: string; appId?: string; sideEffect?: string }[]): string | undefined {
  return actions.filter((a) => a.appId === BROWSER_APP && /^browser\.icons\.v\d+$/.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }))[0]?.id;
}

/** The site of a web address as the Browser keys it (port kept, no leading `www.`), or null for anything but http and https. */
export function linkHost(href: string): string | null {
  try {
    const u = new URL(href);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.host.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** A bare address as it is read: the site and the start of the path, without the query. The full address stays in the tooltip. */
export function displayAddress(href: string): string {
  const host = linkHost(href);
  if (!host) return href;
  const path = new URL(href).pathname.replace(/\/$/, "");
  return `${host}${path.length > PATH_SHOWN ? `${path.slice(0, PATH_SHOWN)}…` : path}`;
}

type Reply = { status: string; output?: unknown };
interface IconCaller {
  invoke(action: string, input?: unknown, opts?: { waitMs?: number }): Promise<Reply>;
}
interface Known {
  icon: string | null;
  until: number;
}

export class AnswerIcons {
  private caller: IconCaller | undefined;
  private action: string | undefined;
  /** Bumped whenever the source changes, so a reply to an older question is dropped. */
  private epoch = 0;
  private readonly known = new Map<string, Known>();
  /** The first address seen for each site waiting to be asked about. */
  private readonly pending = new Map<string, string>();
  /** The sites in the call that is out now. */
  private readonly asking = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inFlight = false;
  private readonly listeners = new Set<() => void>();

  get size(): number {
    return this.known.size;
  }

  /** Point the store at the icon action (or at nothing). The same source again changes nothing. */
  setSource(caller: IconCaller | undefined, action: string | undefined): void {
    const next = caller && action ? action : undefined;
    if (next === this.action && (next === undefined || caller === this.caller)) return;
    this.epoch++;
    this.caller = next ? caller : undefined;
    this.action = next;
    this.known.clear();
    this.pending.clear();
    this.asking.clear();
    this.inFlight = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** The icon Mini already knows for this address, if any. */
  get(url: string): string | undefined {
    const host = linkHost(url);
    return host ? this.known.get(host)?.icon ?? undefined : undefined;
  }

  /** Ask for this address's icon, unless it is known, recently missed, or already on its way. */
  want(url: string): void {
    if (!this.action) return;
    const host = linkHost(url);
    if (!host || this.pending.has(host) || this.asking.has(host)) return;
    const seen = this.known.get(host);
    if (seen && seen.until > Date.now()) return;
    this.pending.set(host, url);
    this.schedule();
  }

  private schedule(): void {
    if (this.timer || this.inFlight || !this.pending.size) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, BATCH_MS);
  }

  private async flush(): Promise<void> {
    const caller = this.caller;
    const action = this.action;
    if (!caller || !action || this.inFlight || !this.pending.size) return;
    const batch = [...this.pending].slice(0, BATCH_MAX);
    for (const [host] of batch) {
      this.pending.delete(host);
      this.asking.add(host);
    }
    const epoch = this.epoch;
    this.inFlight = true;
    let icons: Record<string, unknown> | undefined;
    let refused = false;
    try {
      const res = await caller.invoke(action, { urls: batch.map(([, url]) => url) }, { waitMs: 0 });
      const out = res.status === "ok" && res.output && typeof res.output === "object" ? (res.output as { icons?: unknown }).icons : undefined;
      if (out && typeof out === "object" && !Array.isArray(out)) icons = out as Record<string, unknown>;
      refused = res.status === "pending" || res.status === "denied";
    } catch {
      // A failed read is never shown: the links stay plain.
    }
    if (epoch !== this.epoch) return;
    this.inFlight = false;
    for (const [host] of batch) this.asking.delete(host);
    const now = Date.now();
    for (const [host, url] of batch) {
      const icon = icons && Object.hasOwn(icons, url) && validIcon(icons[url]) ? (icons[url] as string) : null;
      this.remember(host, { icon, until: icon ? Infinity : now + (icons ? MISS_MS : refused ? REFUSED_MS : FAILED_MS) });
    }
    this.notify();
    this.schedule();
  }

  private remember(host: string, entry: Known): void {
    this.known.delete(host);
    this.known.set(host, entry);
    while (this.known.size > KNOWN_MAX) this.known.delete(this.known.keys().next().value as string);
  }
}

/** The one store of this window. The controller points it at the Browser's action once it knows the installed actions. */
export const answerIcons = new AnswerIcons();

/** The known icon for an address, asking for it when it is not known yet. Re-renders only when this address's icon changes. */
export function useAnswerIcon(url: string | undefined): string | undefined {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const shown = url ? answerIcons.get(url) : undefined;
  const last = useRef(shown);
  last.current = shown;
  useEffect(() => {
    if (!url) return;
    answerIcons.want(url);
    return answerIcons.subscribe(() => {
      if (answerIcons.get(url) !== last.current) redraw(0);
      else answerIcons.want(url);
    });
  }, [url]);
  return shown;
}
