// The versions of a board, newest first, by day: a picture of each, when it was and who was at it, what it changed, and its
// name. A named version stands out and is kept for good. Pure view: what a press does is the host's (HistoryMode.tsx).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Button, Icon, IconButton, Skeleton } from "@mini/kit";
import { people } from "./boardSince";
import { VERSION_NAME_MAX, type MomentId, type MomentInfo } from "./history";
import type { Doc } from "./model";
import { CHANGE_KINDS, countWords, totalOf, type ChangeCounts, type ChangeKind } from "./versionDiff";
import { VersionThumb } from "./VersionThumb";

export interface Names {
  /** The room of names: still opening, there, or not to be had. */
  state: "loading" | "ready" | "problem";
  can: boolean;
  problem?: string;
  retry?: () => void;
}

export interface VersionListProps {
  /** Oldest first, as the timeline has them. */
  versions: readonly MomentInfo[];
  current: MomentId | undefined;
  counts: ReadonlyMap<MomentId, ChangeCounts>;
  docAt: (id: MomentId) => Doc | null;
  /** The board now, and what is on it that the newest version does not have yet. */
  live: Doc; ahead: ChangeCounts;
  names: Names;
  /** Open on the field for the board as it is now. */
  naming?: boolean;
  theme: number;
  onPick: (id: MomentId) => void;
  /** Null: the board as it is now. Resolves false when it was not named. */
  onName: (id: MomentId | null, name: string) => Promise<boolean>;
  onUnname: (m: MomentInfo) => void;
}

const DAY = 86_400_000;
export const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** "Today", "Yesterday", "Tuesday" within the week, then the date. */
export function dayOf(at: number, now: number): string {
  const day = new Date(at).setHours(0, 0, 0, 0), days = Math.round((new Date(now).setHours(0, 0, 0, 0) - day) / DAY);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return new Date(at).toLocaleDateString([], { weekday: "long" });
  return new Date(at).toLocaleDateString([], { day: "numeric", month: "long", ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}

/** The sign of each kind of change, the same as on the board (changeDraw.ts). */
export const KindSign = ({ kind, size = 9 }: { kind: ChangeKind; size?: number }) => (kind === "moved" ? <span class="hv-arrow">→</span> : <Icon name={kind === "added" ? "plus" : kind === "removed" ? "minus" : "edit"} size={size} stroke={2.5} />);
/** The counts as small coloured figures, each with its sign; the words are for a screen reader and the tooltip. */
export function CountChips({ counts }: { counts: ChangeCounts }) {
  if (!totalOf(counts)) return null;
  return (
    <span class="hv-chips" title={countWords(counts)}>
      <span class="sr-only">{countWords(counts)}</span>
      {CHANGE_KINDS.filter((k) => counts[k]).map((k) => <span key={k} aria-hidden="true" class="hv-chip num" data-kind={k}><KindSign kind={k} />{counts[k]}</span>)}
    </span>
  );
}

function NameForm({ was, label, save, onSave, onCancel }: { was: string; label: string; save: string; onSave: (name: string) => Promise<boolean>; onCancel: () => void }) {
  const [text, setText] = useState(was), [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  const clean = text.trim();
  const submit = async () => {
    if (!clean || busy) return;
    if (clean === was) { onCancel(); return; }
    setBusy(true);
    if (!(await onSave(clean))) { setBusy(false); field.current?.focus(); }
  };
  return (
    <form class="hv-name" onSubmit={(e) => { e.preventDefault(); void submit(); }}
      onKeyDown={(e) => { if (e.key !== "Escape" || e.isComposing) return; e.preventDefault(); e.stopPropagation(); onCancel(); }}>
      <input ref={field} class="inp" aria-label={label} placeholder="Before the client review" maxLength={VERSION_NAME_MAX} value={text} onInput={(e) => setText(e.currentTarget.value)} readOnly={busy} />
      <span class="hv-name-do">
        <Button size="sm" kind="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button size="sm" kind="primary" type="submit" disabled={!clean} busy={busy}>{save}</Button>
      </span>
    </form>
  );
}

function People({ by }: { by: readonly string[] }) {
  if (!by.length) return null;
  return <span class="hv-people"><span class="hv-faces" aria-hidden="true">{by.slice(0, 3).map((n) => <Avatar key={n} name={n} size={16} />)}</span><span class="hv-who">{people(by)}</span></span>;
}

export function VersionList({ versions, current, counts, docAt, live, ahead, names, naming, theme, onPick, onName, onUnname }: VersionListProps) {
  const [editing, setEditing] = useState<MomentId | "now" | null>(naming ? "now" : null);
  const [onlyNamed, setOnlyNamed] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const named = versions.filter((v) => v.name).length, only = onlyNamed && named > 0;
  const now = Date.now();
  const days = useMemo(() => {
    const out: { day: string; rows: MomentInfo[] }[] = [];
    for (let i = versions.length - 1; i >= 0; i--) {
      const v = versions[i];
      if (!v || (only && !v.name)) continue;
      const day = dayOf(v.at, now), last = out[out.length - 1];
      if (last?.day === day) last.rows.push(v); else out.push({ day, rows: [v] });
    }
    return out;
  }, [versions, only, Math.floor(now / DAY)]);
  const shown = days.flatMap((d) => d.rows);
  // The version on show stays in sight as somebody steps or plays through the rest. Only the list scrolls, never the page.
  useEffect(() => {
    const box = list.current, row = box?.querySelector<HTMLElement>('[aria-current="true"]')?.closest<HTMLElement>("li");
    if (!box || !row) return;
    const top = row.offsetTop, room = 34;
    if (top < box.scrollTop + room) box.scrollTop = Math.max(0, top - room); else if (top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + row.offsetHeight - box.clientHeight + 8;
  }, [current, only]);
  const move = (e: KeyboardEvent) => {
    const by = { ArrowDown: 1, ArrowUp: -1, ArrowLeft: 1, ArrowRight: -1, Home: -Infinity, End: Infinity }[e.key];
    if (by === undefined || (e.target as HTMLElement).tagName === "INPUT") return;
    const i = shown.findIndex((v) => v.id === current), to = shown[Math.max(0, Math.min(shown.length - 1, i + by))];
    if (!to) return;
    e.preventDefault();
    onPick(to.id);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true }));
  };
  const newest = versions[versions.length - 1], fresh = totalOf(ahead) > 0;
  const nowNamed = !fresh && newest?.name;
  return (
    <div class="hv-list">
      <div class="hv-now">
        {editing === "now" ? (
          <NameForm was="" label="Name of this version" save="Save" onCancel={() => setEditing(null)}
            onSave={async (name) => { const ok = await onName(null, name); if (ok) setEditing(null); return ok; }} />
        ) : (
          <>
            <VersionThumb read={() => live} stamp={`now ${live.size} ${countWords(ahead)}`} theme={theme} />
            <span class="hv-what">
              <strong>On the board now</strong>
              <small>{fresh ? <>Since the last version <CountChips counts={ahead} /></> : nowNamed ? `Saved as “${nowNamed}”` : newest ? "The same as the last version" : "Not saved yet"}</small>
            </span>
            {names.can && !nowNamed && live.size > 0 && <Button size="sm" icon="bookmark" label="Save this version" title="Give the board as it is now a name, and keep it" onClick={() => setEditing("now")}>Save</Button>}
          </>
        )}
      </div>
      {names.state === "problem" && (
        <p class="hv-trouble" role="status">Names could not be loaded. The versions are all here. {names.retry && <button type="button" class="hv-link" onClick={names.retry}>Try again</button>}</p>
      )}
      {named > 0 && (
        <div class="hv-filter">
          <button type="button" class="hv-only" aria-pressed={only} onClick={() => setOnlyNamed(!only)}><Icon name="bookmark" size={13} />Named only <span class="num">{named}</span></button>
        </div>
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the rows' own buttons, which are what is pressed */}
      <div class="hv-scroll" ref={list} onKeyDown={move}>
        {days.map(({ day, rows }) => (
          <section key={day} aria-label={day}>
            <h3 class="hv-day">{day}</h3>
            <ol>
              {rows.map((v) => {
                const on = v.id === current, c = counts.get(v.id), first = v.id === versions[0]?.id;
                const said = v.name ?? (v.note === "before-restore" ? "Before a restore" : clock(v.at));
                return (
                  <li key={v.id} class="hv-row" data-named={v.name ? "" : undefined} data-on={on ? "" : undefined}>
                    {editing === v.id ? (
                      <NameForm was={v.name ?? ""} label={v.name ? `New name for ${v.name}` : `Name of the version of ${clock(v.at)}`} save={v.name ? "Rename" : "Save"} onCancel={() => setEditing(null)}
                        onSave={async (name) => { const ok = await onName(v.id, name); if (ok) setEditing(null); return ok; }} />
                    ) : (
                      <>
                        <button type="button" class="hv-pick" aria-current={on ? "true" : undefined} tabIndex={on || (!shown.some((s) => s.id === current) && v === shown[0]) ? 0 : -1} onClick={() => onPick(v.id)}>
                          <VersionThumb read={() => docAt(v.id)} stamp={v.id} theme={theme} />
                          <span class="hv-what">
                            <strong>{v.name && <Icon name="bookmark" size={13} />}<span>{said}</span></strong>
                            <small>{said !== clock(v.at) && <span class="num">{clock(v.at)}</span>}<People by={v.by} /></small>
                            <small>{first ? "The first version" : c && (totalOf(c) ? <CountChips counts={c} /> : "No changes")}</small>
                          </span>
                        </button>
                        {names.can && (
                          <span class="hv-do">
                            <IconButton icon={v.name ? "edit" : "bookmark"} size={14} label={v.name ? `Rename ${v.name}` : `Name the version of ${clock(v.at)}`} onClick={() => setEditing(v.id)} />
                            {v.name && <IconButton icon="x" size={14} label={`Take the name off ${v.name}`} onClick={() => onUnname(v)} />}
                          </span>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
        ))}
      </div>
    </div>
  );
}

/** While the history opens: rows in the shape of the ones to come. */
export const VersionListLoading = () => (
  <div class="hv-list" aria-hidden="true">
    <div class="hv-scroll">
      {[0, 1, 2, 3, 4].map((i) => <div key={i} class="hv-row hv-wait"><Skeleton width={76} height={52} radius={8} /><span class="hv-what"><Skeleton width={i % 2 ? "62%" : "78%"} height={11} /><Skeleton width="44%" height={9} /></span></div>)}
    </div>
  </div>
);
