// The pages being watched, first in the Routines tab: what is looked for, when it was last looked at, what was found, and the
// way to pause, change or stop each one. A watched page is a routine (../pageWatch.ts), shown as the page it is.
import { Button, Card, ErrorNote, Icon, IconButton, MenuItem, MenuSep, Popover, Toggle, ago } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { describeSchedule, formatWhen } from "../core";
import { lookWords, siteName, watchOf, type WatchState } from "../pageWatch";
import { type DeletedRoutine, type RoutineRow, api, explain } from "./api";
import { focusFell } from "./focus";
import { openPage, readWatchStates, stopWatch } from "./watches";
import "./watch.css";

const MENU = 230;
const since = (at: number, now: number): string => { const w = ago(at, Math.max(now, at)); return /^(Just now|Yesterday)$/.test(w) ? w.toLowerCase() : w; };

export function WatchedPages({ rows, open, setOpen, tz, refresh, onEdit, onDeleted }: {
  rows: RoutineRow[]; open: string | null; setOpen: (id: string | null) => void; tz: number; refresh: () => Promise<void>;
  onEdit: (r: RoutineRow, words?: boolean) => void; onDeleted: (d: DeletedRoutine) => void;
}) {
  const [states, setStates] = useState<Record<string, WatchState>>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  // Read again with every listing: a check that ran refreshes the routines (parts.tsx useData).
  useEffect(() => {
    let live = true;
    void readWatchStates(rows.map((r) => r.id)).then((all) => { if (live) setStates(all); });
    return () => { live = false; };
  }, [rows]);

  const list = useRef<HTMLElement>(null);
  const stoppedAt = useRef<number>();
  useLayoutEffect(() => {
    if (stoppedAt.current === undefined || !focusFell()) return;
    const left = list.current?.querySelectorAll<HTMLElement>(".rc-row-open") ?? [];
    (left[Math.min(stoppedAt.current, left.length - 1)] ?? document.querySelector<HTMLElement>(".rc-tab .btn, .rc-tab button"))?.focus({ preventScroll: true });
    stoppedAt.current = undefined;
  }, [rows]);

  const during = async (r: RoutineRow, work: () => Promise<void>) => {
    if (busy.has(r.id)) return;
    setErr(null);
    setBusy((b) => new Set([...b, r.id]));
    try { await work(); } catch (e) { setErr(explain(e)); } finally { setBusy((b) => new Set([...b].filter((x) => x !== r.id))); }
  };
  const check = (r: RoutineRow) => during(r, async () => {
    const out = await api.runNow(r.id);
    setSaid(`${r.label}: ${out.skipped ? "Mini is looking at it already." : out.record?.summary ?? "Looked at."}`);
    await refresh();
  });
  const pause = (r: RoutineRow, on: boolean) => during(r, async () => {
    await api.saveRoutine({ ...r, enabled: on, ...(on ? { pausedReason: undefined, skipUntil: undefined } : {}), updatedAt: Date.now() });
    await refresh();
  });
  const stop = (r: RoutineRow) => during(r, async () => {
    const d = await stopWatch(r);
    stoppedAt.current = rows.findIndex((x) => x.id === r.id);
    if (open === r.id) setOpen(null);
    onDeleted(d);
    await refresh();
  });

  if (!rows.length) return null;
  const now = Date.now();
  return (
    <section ref={list} class="rc-list rc-watched" aria-labelledby="rc-watched-h" data-mini-region="watched-pages" data-mini-region-label="Pages being watched">
      <h2 id="rc-watched-h" class="rc-sec">Pages being watched</h2>
      <div class="sr-only" role="status">{said}</div>
      {err && <ErrorNote error={err} />}
      {rows.map((r) => {
        const watch = watchOf(r);
        if (!watch) return null;
        const s = states[r.id] ?? {}, url = r.inputs.url ?? "", on = r.enabled, working = busy.has(r.id), expanded = open === r.id;
        const next = on ? r.host?.nextAt ?? undefined : undefined;
        // What was told is over: the words went again, or came back.
        const over = s.present !== undefined && s.present !== (watch.look === "appears");
        const noisy = !on && s.noisy === true;
        return (
          <Card key={r.id} style={{ padding: 0 }}>
            <div class={`rc-row${working ? " busy" : ""}${menu?.id === r.id ? " menu-open" : ""}${expanded ? " open" : ""}`}>
              <button type="button" class="rc-row-open" aria-expanded={expanded} aria-label={expanded ? `Hide the last looks at ${r.label}` : `Show the last looks at ${r.label}`} aria-describedby={`watch-${r.id}`} onClick={() => setOpen(expanded ? null : r.id)}>
                <span class="chev"><Icon name={expanded ? "down" : "right"} size={14} /></span>
                <span class="main" id={`watch-${r.id}`}>
                  <span class="t">{r.label || siteName(url)}</span>
                  <span class="s">
                    <span><Icon name="globe" size={11} />{siteName(url)}</span>
                    <span>{lookWords(watch)}</span>
                    <span>{describeSchedule(r.schedule)}</span>
                  </span>
                  <span class="s">
                    <span>{working ? "Looking now…" : s.at ? `Looked ${since(s.at, now)}` : "Not looked at yet"}{!working && (on ? next ? `, next ${formatWhen(next, tz, now, r.schedule.timeZone).replace(/^T/, "t")}` : "" : ", paused")}</span>
                    {s.why && on && <span class="rc-err">{`Last look did not work: ${s.why}`}</span>}
                  </span>
                  {s.line && s.foundAt !== undefined && <span class="found"><Icon name="bell" size={11} /><span>{s.line} <span class="rc-sub">{since(s.foundAt, now)}{over ? `, ${watch.look === "appears" ? "gone" : "back"} again at the last look` : ""}</span></span></span>}
                  {!on && r.pausedReason && <span class="s"><span class={noisy ? undefined : "rc-err"}>{r.pausedReason}</span></span>}
                </span>
              </button>
              <div class="rc-row-acts">
                <Toggle on={on} disabled={working} label={`Watch ${r.label}`} onChange={(v) => void pause(r, v)} />
                <Button size="sm" icon="refresh" label={`Look now: ${r.label}`} disabled={working} onClick={() => void check(r)}>{working ? "Looking…" : "Look now"}</Button>
              </div>
              <IconButton icon="more" label={`More for ${r.label}`} haspopup="menu" expanded={menu?.id === r.id}
                onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu?.id === r.id ? null : { id: r.id, x: b.right - MENU, y: b.bottom + 4 }); }} />
            </div>
            {noisy && (
              <div class="rc-watch-noisy">
                <Button size="sm" icon="search" onClick={() => onEdit(r, true)}>Choose a word or phrase…</Button>
                <Button size="sm" kind="ghost" onClick={() => void pause(r, true)}>Keep telling me</Button>
              </div>
            )}
            {menu?.id === r.id && (
              <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${r.label}`} onClose={() => setMenu(null)}>
                <MenuItem icon="popout" onClick={() => { setMenu(null); openPage(url, true); }}>Open the page</MenuItem>
                <MenuItem icon="refresh" disabled={working} onClick={() => { setMenu(null); void check(r); }}>Look now</MenuItem>
                <MenuItem icon={on ? "pause" : "play"} disabled={working} onClick={() => { setMenu(null); void pause(r, !on); }}>{on ? "Pause" : "Resume"}</MenuItem>
                <MenuItem icon="edit" onClick={() => { setMenu(null); onEdit(r); }}>Change what to look for…</MenuItem>
                <MenuSep />
                <MenuItem icon="trash" danger disabled={working} onClick={() => { setMenu(null); void stop(r); }}>Stop watching</MenuItem>
              </Popover>
            )}
            {expanded && (
              // biome-ignore lint/a11y/useSemanticElements: a named group, not a form's fieldset
              <div class="rc-hist mini-settle-sm" role="group" aria-label={`Last looks at ${r.label}`}>
                {r.history.length === 0 ? <div class="rc-sub">No looks yet.</div> : r.history.map((h) => <div class="h" key={h.id}><span class="when">{formatWhen(h.at, tz, now)}</span><span class="sum">{h.summary}</span></div>)}
              </div>
            )}
          </Card>
        );
      })}
    </section>
  );
}
