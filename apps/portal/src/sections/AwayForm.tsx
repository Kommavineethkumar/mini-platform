// "Add time away" and "Change": the days, a note and who covers, with what the team will see under it. It asks for no reason, and
// says who reads what is written. What can be kept is ../timeAway.ts; the Portal checks again.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, DateField, Dialog, ErrorNote, Listbox, Segmented, TextArea } from "@mini/kit";
import { toPortalError } from "../host";
import { Avatar, toast } from "../kitx";
import { addDays, isoDay } from "../projects";
import { useSession } from "../session";
import { NOTE_MAX, awayWords, cap, coverClash, draftOf, freshDraft, lengthWords, partOf, problemOf, spanWords, withFrom, withPart, withUntil, type Away, type AwayDraft, type Part, type Problem } from "../timeAway";
import { addAway, changeAway } from "../timeAwayApi";
import type { Person } from "../types";
import { tellAway } from "../useTimeAway";
import { bare } from "../util";

const PARTS: { value: Part; label: string }[] = [{ value: "day", label: "All day" }, { value: "morning", label: "Morning" }, { value: "afternoon", label: "Afternoon" }];

/** Who can cover: members who are not guests, those in one of the person's own workspaces first. */
export function coversFor(people: readonly Person[], me: string): Person[] {
  const mine = new Set(people.find((p) => bare(p.userId) === me)?.teams?.map((t) => t.workspaceId));
  const near = (p: Person) => (p.teams?.some((t) => mine.has(t.workspaceId)) ? 0 : 1);
  return people.filter((p) => bare(p.userId) !== me && p.role !== "guest").sort((a, b) => near(a) - near(b) || a.name.localeCompare(b.name));
}

export function AwayForm({ entry, away, people, now, onClose }: {
  /** The one that is changed; none for a new one. */ entry?: Away | undefined; away: readonly Away[]; people: readonly Person[]; now: Date; onClose: () => void;
}) {
  const s = useSession(), org = bare(s.org.id), me = bare(s.me.user.id), today = isoDay(now);
  const others = useMemo(() => away.filter((a) => bare(a.userId) === me && a.id !== entry?.id), [away, entry?.id, me]);
  const [d, setD] = useState<AwayDraft>(() => (entry ? draftOf(entry) : freshDraft(others, today)));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false), live = useRef(true);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const edit = (next: AwayDraft) => { if (!sending.current) { setProblem(null); setError(""); setD(next); } };
  const covers = useMemo(() => coversFor(people, me), [people, me]);
  const found = problemOf(d, others, now), cover = covers.find((p) => bare(p.userId) === d.cover), clash = coverClash(d, away);
  const one = d.from === d.until, wrong = (field: Problem["field"]) => (problem?.field === field ? problem.words : undefined);
  const myName = s.me.user.name || s.me.user.email;

  const save = async () => {
    if (sending.current) return;
    if (found) { setProblem(found); return; }
    sending.current = true; setBusy(true); setError("");
    try {
      if (entry) await changeAway(org, entry.id, d); else await addAway(org, d);
      toast(entry ? "Your time away is changed" : `You are away ${spanWords(d, now)}`);
      tellAway();
      sending.current = false;
      if (live.current) onClose();
    } catch (e) {
      const failed = toPortalError(e), field = (failed.detail as { field?: string } | undefined)?.field;
      const at = field === "coverId" ? "cover" : field;
      if (at === "from" || at === "until" || at === "note" || at === "cover") setProblem({ field: at, words: failed.message });
      else setError(`Not saved. ${failed.message || "Try again."}`);
      // Another device of theirs may have entered days since: what is there now is read again.
      tellAway();
    } finally { sending.current = false; if (live.current) setBusy(false); }
  };

  return (
    <Dialog title={entry ? "Change your time away" : "Add time away"} width={480} onClose={() => { if (!sending.current) onClose(); }} typed={[d.from, d.until, d.fromNoon, d.untilNoon, d.note, d.cover]}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : entry ? "Save changes" : "Add time away"}</Button></>}>
      <div class="ta-form">
        <div class="ta-form-days">
          <div>
            <DateField label="First day away" value={d.from} min={entry && entry.from < today ? entry.from : addDays(today, -31)} max={addDays(today, 365)} error={wrong("from")} onInput={(v) => edit(withFrom(d, v))} disabled={busy} />
            {!one && <Checkbox size="sm" checked={d.fromNoon} onChange={(fromNoon) => edit({ ...d, fromNoon })} label="Only from midday" disabled={busy} />}
          </div>
          <div>
            <DateField label="Last day away" value={d.until} min={d.from || today} max={addDays(today, 365)} error={wrong("until")} onInput={(v) => edit(withUntil(d, v))} disabled={busy} />
            {!one && <Checkbox size="sm" checked={d.untilNoon} onChange={(untilNoon) => edit({ ...d, untilNoon })} label="Only until midday" disabled={busy} />}
          </div>
        </div>
        {one && <Segmented<Part> kind="choice" label="Part of the day" items={PARTS} value={partOf(d)} onChange={(p) => edit(withPart(d, p))} />}
        <div>
          <TextArea label="Note (optional)" rows={2} value={d.note} maxLength={NOTE_MAX} disabled={busy} error={wrong("note")} onInput={(note) => edit({ ...d, note })} placeholder="Anything your team should know, like where the files are" />
          <div class="hint ta-form-hint"><span>Members of {s.org.name} can read it. Guests cannot.</span>{d.note.length > NOTE_MAX - 60 && <span class="num">{NOTE_MAX - d.note.length} left</span>}</div>
        </div>
        <div>
          <Listbox label="Who covers for you (optional)" value={d.cover} disabled={busy} invalid={!!wrong("cover")} onChange={(cover) => edit({ ...d, cover })}
            hint={wrong("cover") ?? (cover ? `${cover.name} is told, and can say if they cannot.` : undefined)}
            options={[{ value: "", label: "Nobody" }, ...covers.map((p) => ({ value: bare(p.userId), label: p.name, sub: p.title || p.email || undefined, lead: <Avatar name={p.name} size={22} /> }))]} />
          {clash && cover && <p class="ta-row-warn" role="status" style={{ margin: "var(--sp-15) 0 0" }}><span>{cover.name} is away {spanWords(clash, now)}. You can still choose them.</span></p>}
        </div>
        {(!found || found.field === "note") && <div class="ta-see" aria-live="polite">
          <span class="lbl">Your team sees</span>
          <div class="ta-box"><Avatar name={myName} size={32} />
            <div class="ta-box-main"><b>{myName}</b>
              <span>{cap(awayWords(d, now))}. {cover ? `${cover.name} covers.` : ""}</span>
              {d.note.trim() && <p class="ta-notewords">{d.note.trim()}</p>}
            </div>
            <span class="muted num" style={{ fontSize: "var(--fs-sm)", flex: "none" }}>{lengthWords(d)}</span>
          </div>
        </div>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
