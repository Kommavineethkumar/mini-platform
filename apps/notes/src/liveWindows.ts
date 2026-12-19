// Live windows (Labs: Notes `labsLiveWindow`, with Creative's own; docs/design/live-windows.md). A Creative session's link on a
// line of its own in a note's preview becomes a small window on the session (kit LiveWindow), fed by `work.glance.creative`:
// asked once when the note opens, then watched while the note is on screen, so cards land in the window as people write
// them. When Creative is not running the window keeps the last look, kept on this device, and says when it was seen.
//
// Nothing here writes to the note: the link stays the note's text, exactly as pasted. Off, a link reads as it always did.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, readGlanceLink, WORK_GLANCE_LIMITS, WORK_GLANCE_RENEW_MS, workGlanceSource, parseWorkGlance, type GlanceLinkTarget, type MiniLink, type WorkGlance, type WorkGlanceSource } from "@mini/sdk";

/** Notes' own Labs switch, in its manifest (default off). */
export const LIVE_WINDOW_SETTING = "labsLiveWindow";
export const liveWindowLab = (settings: Readonly<Record<string, unknown>> | null | undefined): boolean => settings?.[LIVE_WINDOW_SETTING] === true;

/** Where the last look at a session is kept on this device, for a window to show while Creative is not running. */
export const SNAPSHOT_KEY = (session: string): string => `livewin.v1.${session}`;

/** Creative's kinds, in the words its own home uses, and their icons. */
const MEETING = { label: "Meeting", icon: "users" };
const KINDS: Record<string, { label: string; icon: string }> = {
  meeting: MEETING,
  brainstorm: { label: "Brainstorm", icon: "zap" },
  build: { label: "Build session", icon: "code" },
  review: { label: "Review", icon: "eye" },
};
export const kindOfGlance = (kind: string): { label: string; icon: string } => KINDS[kind] ?? MEETING;

/**
 * The Creative sessions a note's text shows as live windows: lines that are nothing but a session link, outside code, in
 * order, each session once, four at most (as many as one watch can follow).
 */
export function liveWindowLinks(text: string): GlanceLinkTarget[] {
  const out: GlanceLinkTarget[] = [];
  let fence: string | null = null;
  for (const raw of text.split("\n")) {
    const fenceMark = /^\s*(`{3,}|~{3,})/.exec(raw)?.[1];
    if (fenceMark) { const mark = fenceMark.charAt(0); fence = fence === null ? mark : mark === fence ? null : fence; continue; }
    if (fence !== null) continue;
    const t = readGlanceLink(raw);
    if (t && !out.some((o) => o.session === t.session)) out.push(t);
    if (out.length >= WORK_GLANCE_LIMITS.sessions) break;
  }
  return out;
}

/** One window's state: the session as last seen, whether Creative is answering now, and when it was seen. */
export interface LiveWindowState { glance: WorkGlance | null; live: boolean; seenAt?: number }

/** A kept look, read back strictly: anything not a glance of this session is nothing. */
export function readSnapshot(session: string, v: unknown): { glance: WorkGlance; seenAt: number } | null {
  if (!v || typeof v !== "object") return null;
  const o = v as { glance?: unknown; seenAt?: unknown };
  const g = parseWorkGlance(o.glance);
  if (!g || g.session !== session || typeof o.seenAt !== "number" || !Number.isFinite(o.seenAt) || o.seenAt < 0) return null;
  return { glance: g, seenAt: o.seenAt };
}

interface Kv { get(key: string, ws?: string): Promise<unknown>; set(key: string, v: unknown, ws?: string): Promise<unknown> }
export interface LiveWindowsHost {
  link: Pick<MiniLink, "consume"> | null | undefined;
  kv: Kv | null;
  workspace?: string;
  now?: () => number;
  /** Whether the note is on screen: a hidden frame stops renewing the watch, and Creative lets the rooms go. */
  visible?: () => boolean;
  onVisible?: (fn: () => void) => () => void;
}

/**
 * Follows the given sessions while there are any: asks each once, keeps a watch on all of them renewed while visible, and
 * takes each publish. Keeps the newest look of each session on this device, at most once every few seconds a session.
 */
export class LiveWindowsFeed {
  private source: WorkGlanceSource | null = null;
  private state = new Map<string, LiveWindowState>();
  private kept = new Map<string, number>();
  private renew: ReturnType<typeof setInterval> | null = null;
  private offs: (() => void)[] = [];
  private closed = false;

  constructor(private sessions: readonly string[], private host: LiveWindowsHost, private onChange: (s: ReadonlyMap<string, LiveWindowState>) => void) {
    for (const s of sessions) this.state.set(s, { glance: null, live: false });
    if (!sessions.length) return;
    void this.loadKept();
    this.source = workGlanceSource(host.link);
    this.offs.push(this.source.onStatus((up) => { this.setLive(up); if (up) void this.start(); }));
    this.offs.push(this.source.onGlances((list) => { for (const g of list) this.take(g); }));
    if (host.onVisible) this.offs.push(host.onVisible(() => { if (this.visible()) void this.watch(); }));
    void this.start();
  }

  private now() { return (this.host.now ?? Date.now)(); }
  private visible() { return this.host.visible ? this.host.visible() : true; }

  private async loadKept() {
    const kv = this.host.kv;
    if (!kv) return;
    for (const s of this.sessions) {
      let v: unknown;
      try { v = await kv.get(SNAPSHOT_KEY(s), this.host.workspace); } catch { continue; }
      const snap = readSnapshot(s, v);
      const cur = this.state.get(s);
      if (!snap || this.closed || !cur || cur.glance) continue;
      this.state.set(s, { glance: snap.glance, live: cur.live, seenAt: snap.seenAt });
      this.emit();
    }
  }

  private async start() {
    const src = this.source;
    if (!src || this.closed) return;
    const asked = await Promise.all(this.sessions.map((s) => src.ask(s)));
    if (this.closed) return;
    asked.forEach((g) => { if (g) this.take(g); });
    if (src.up) this.setLive(true);
    await this.watch();
    if (!this.renew) this.renew = setInterval(() => { if (this.visible()) void this.watch(); }, WORK_GLANCE_RENEW_MS);
  }

  private async watch() {
    if (!this.source || this.closed || !this.visible()) return;
    await this.source.watch(this.sessions);
  }

  private setLive(up: boolean) {
    let changed = false;
    for (const [s, w] of this.state) if (w.live !== up) { this.state.set(s, { ...w, live: up }); changed = true; }
    if (changed) this.emit();
  }

  private take(g: WorkGlance) {
    if (this.closed || !this.state.has(g.session)) return;
    const seenAt = this.now();
    this.state.set(g.session, { glance: g, live: true, seenAt });
    this.emit();
    // Keep the look for when Creative is not running; not more than once every five seconds a session.
    const kv = this.host.kv;
    if (kv && seenAt - (this.kept.get(g.session) ?? -Infinity) >= 5000) {
      this.kept.set(g.session, seenAt);
      kv.set(SNAPSHOT_KEY(g.session), { glance: g, seenAt }, this.host.workspace).catch(() => { /* not kept: the window still shows it */ });
    }
  }

  private emit() { if (!this.closed) this.onChange(new Map(this.state)); }

  close() {
    this.closed = true;
    if (this.renew) clearInterval(this.renew);
    for (const off of this.offs.splice(0)) off();
    this.source?.close();
    this.source = null;
  }
}

const hostOf = (): LiveWindowsHost => {
  const m = mini as unknown as { link?: MiniLink; kv?: Kv; context?: { workspace?: string } };
  let link: MiniLink | undefined, kv: Kv | null = null, workspace: string | undefined;
  try { link = m.link; } catch { link = undefined; }
  try { kv = m.kv ?? null; } catch { kv = null; }
  try { workspace = m.context?.workspace; } catch { workspace = undefined; }
  return {
    link, kv, workspace,
    visible: () => typeof document === "undefined" || document.visibilityState !== "hidden",
    onVisible: (fn) => { if (typeof document === "undefined") return () => {}; document.addEventListener("visibilitychange", fn); return () => document.removeEventListener("visibilitychange", fn); },
  };
};

/** The live windows of a note's text while the lab is on: each session's state, by session. Off: nothing is asked. */
export function useLiveWindows(text: string, on: boolean): ReadonlyMap<string, LiveWindowState> {
  const links = useMemo(() => (on ? liveWindowLinks(text) : []), [text, on]);
  const key = links.map((l) => l.session).join(" ");
  const [state, setState] = useState<ReadonlyMap<string, LiveWindowState>>(new Map());
  const host = useRef<LiveWindowsHost | null>(null);
  useEffect(() => {
    if (!key) { setState(new Map()); return; }
    host.current ??= hostOf();
    const feed = new LiveWindowsFeed(key.split(" "), host.current, setState);
    return () => feed.close();
  }, [key]);
  return state;
}

/** Notes' `labsLiveWindow`, followed live; off when Notes is not hosted. */
export function useLiveWindowLab(): boolean {
  const [on, setOn] = useState(() => { try { return liveWindowLab(mini.settings); } catch { return false; } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(liveWindowLab(s as Record<string, unknown>))); } catch { return undefined; } }, []);
  return on;
}

/** Open the session in Creative, beside the note. */
export function hopIn(t: GlanceLinkTarget): void {
  try {
    mini.ui.openView({ app: "dev.mini.creative", view: "main", slot: "pane", params: { session: t.session, ...(t.ws ? { ws: t.ws } : {}), ...(t.prj ? { prj: t.prj } : {}) } });
  } catch { /* Creative is not installed: the link stays a link */ }
}
