// A download that takes a while, as a live entry in the island and the menu bar's "Working now" (CONTRACT § 3.11): how far it is,
// Cancel while it is the only one, and how it ended. One entry for all of this view's downloads. It never names a file or a site:
// the island is also seen while Mini is locked, and a download may be from a private tab.
import type { ActivityPatch, ActivitySpec, MiniActivities } from "@mini/sdk/activities";
import type { Download } from "./core/downloads";

/** Shorter ones are over before anyone waits for them; the quiet note and the count in the top band say those. */
export const SHOW_AFTER_MS = 5_000;
/** At most one change a second goes out, however fast the bytes come. */
const EVERY_MS = 1_000;
/** With no word from this view for this long the entry dims: its pane was closed, and the download with it. */
const STALE_MS = 90_000;
export const CANCEL = "cancel";

const MB = 1_000_000;
const amount = (n: number) => (n >= 1000 * MB ? `${(n / (1000 * MB)).toFixed(1)} GB` : `${Math.max(1, Math.round(n / MB))} MB`);

/** What the entry says about the downloads under way. */
export function runningWords(list: readonly Download[]): { title: string; subtitle: string | null; progress: number | null; cancel?: string } {
  const one = list.length === 1 ? list[0] : undefined;
  const known = list.every((d) => (d.totalBytes ?? 0) > 0 && d.receivedBytes !== undefined);
  const got = list.reduce((n, d) => n + (d.receivedBytes ?? 0), 0), all = list.reduce((n, d) => n + (d.totalBytes ?? 0), 0);
  return {
    title: one ? "Downloading a file" : `Downloading ${list.length} files`,
    subtitle: known ? `${amount(Math.min(got, all))} of ${amount(all)}` : got > 0 ? `${amount(got)} so far` : null,
    progress: known ? Math.min(1, got / all) : null,
    ...(one?.wvId && one.downloadId ? { cancel: one.id } : {}),
  };
}

/** How it ended, from every download the entry was about. */
export function endedWords(list: readonly Download[]): { title: string; subtitle?: string; icon: string; tint?: "ok" | "warn" } {
  const done = list.filter((d) => d.state === "completed").length, failed = list.filter((d) => d.state === "failed").length;
  if (failed) return { title: list.length === 1 ? "The download did not finish" : `${failed} of ${list.length} downloads did not finish`, subtitle: "Open Browser to see why", icon: "warn", tint: "warn" };
  if (done) return { title: done === 1 ? "Download finished" : `${done} downloads finished`, icon: "check", tint: "ok" };
  return { title: "Download cancelled", icon: "x" };
}

export interface DownloadHost {
  activities: Pick<MiniActivities, "start" | "update" | "end" | "onAction" | "onOpen" | "onDismiss">;
  cancel(rowId: string): void;
  /** Open the Downloads list. */
  open(): void;
  /** Whether the entry is up, so the plain count beside it can step back. */
  shown(on: boolean): void;
}

/** Follow this view's downloads. `see(list)` is given the list on every change; `stop` lets go. `id` is this view's own. */
export function followDownloads(host: DownloadHost, id: string): { see(list: readonly Download[]): void; stop(): void } {
  const about = new Set<string>();
  let list: readonly Download[] = [];
  let up = false, closed = false, sent = "", cancel: string | undefined;
  let wait: ReturnType<typeof setTimeout> | undefined, next: ReturnType<typeof setTimeout> | undefined;
  let last: Promise<unknown> = Promise.resolve();
  const send = (call: () => Promise<unknown>) => { last = last.then(call).catch(() => {}); };
  const running = () => list.filter((d) => d.state === "started");

  const say = (first: boolean) => {
    const now = running(), w = runningWords(now);
    for (const d of now) about.add(d.id);
    cancel = w.cancel;
    const words: ActivityPatch = { title: w.title, subtitle: w.subtitle, progress: w.progress, actions: w.cancel ? [{ id: CANCEL, label: "Cancel" }] : null };
    // Percent is as fine as the bar shows; the stale time moves on by itself now and then even when nothing else does.
    const key = JSON.stringify([w.title, w.subtitle, w.progress === null ? null : Math.round(w.progress * 100), w.cancel, Math.floor(Date.now() / (STALE_MS / 3))]);
    if (!first && key === sent) return;
    sent = key;
    const staleAt = Date.now() + STALE_MS;
    if (first) {
      const spec: ActivitySpec = { id, kind: "download", title: w.title, icon: "download", startedAt: Math.min(...now.map((d) => d.startedAt)), staleAt,
        ...(w.subtitle ? { subtitle: w.subtitle } : {}), ...(w.progress === null ? {} : { progress: w.progress }), ...(w.cancel ? { actions: [{ id: CANCEL, label: "Cancel" }] } : {}) };
      send(() => host.activities.start(spec));
    } else send(() => host.activities.update(id, { ...words, staleAt }));
  };
  const tick = () => {
    next = undefined;
    if (!up || !running().length) return;
    if (!closed) say(false);
    next = setTimeout(tick, EVERY_MS);
  };
  const begin = () => {
    wait = undefined;
    if (up || !running().length) return;
    up = true; closed = false; about.clear();
    host.shown(true);
    say(true);
    next = setTimeout(tick, EVERY_MS);
  };
  const finish = () => {
    clearTimeout(next); next = undefined;
    up = false; cancel = undefined; sent = "";
    const final = endedWords(list.filter((d) => about.has(d.id)));
    host.shown(false);
    // One the person closed is ended without a word; it may start again for the next download.
    const opts = closed ? { dismissAfterMs: 0 } : { final, ...(final.tint === "warn" ? { dismissAfterMs: 15_000 } : {}) };
    send(() => host.activities.end(id, opts));
  };
  const offs = [
    host.activities.onAction((e) => { if (e.id === id && e.action === CANCEL && cancel) host.cancel(cancel); }),
    host.activities.onOpen((e) => { if (e.id === id) host.open(); }),
    host.activities.onDismiss((e) => { if (e.id === id) { closed = true; host.shown(false); } }),
  ];
  return {
    see(rows) {
      list = rows;
      const now = running();
      if (up) { if (now.length) { for (const d of now) about.add(d.id); } else finish(); return; }
      if (!now.length) { clearTimeout(wait); wait = undefined; return; }
      wait ??= setTimeout(begin, SHOW_AFTER_MS);
    },
    stop() {
      clearTimeout(wait); clearTimeout(next);
      for (const off of offs) off();
      if (up) { up = false; send(() => host.activities.end(id, { dismissAfterMs: 0 })); }
    },
  };
}
