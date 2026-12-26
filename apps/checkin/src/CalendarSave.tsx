// The page that copies some days of the calendar, or saves them as a Markdown file. See calendarText.ts.
import { useEffect, useMemo, useState } from "preact/hooks";
import { saveMarkdown } from "@mini/bring/save";
import { Button, Checkbox, Dialog, ErrorNote, Field } from "@mini/kit";
import { dateOf, dayIn, isFiltering, isRealDay, NO_FILTER, type Filter } from "./calendar";
import { pickedDays, pickedText, type Pick } from "./calendarText";

export function CalendarSave({ first, posts, nameOf, zone, filter, alone, since, today, reading, onBack, onClose }: { /** Earlier ones are on their way. */ reading: boolean; /** Asks for the check-ins from this day on. */ onBack?(day: string): void; /** The days that show now. */ first: { from: string; to: string }; posts: Pick["posts"]; nameOf: Pick["nameOf"]; zone: string; filter: Filter; alone: boolean; /** Older ones than this are not loaded. */ since: number; today: string; onClose(): void }) {
  const [from, setFrom] = useState(first.from), [to, setTo] = useState(first.to > today && first.from <= today ? today : first.to), [some, setSome] = useState(isFiltering(filter));
  const [said, setSaid] = useState(""), [problem, setProblem] = useState<string | null>(null);
  const right = isRealDay(from) && isRealDay(to) && from <= to, pick: Pick = { posts, nameOf, from, to, zone, filter: some ? filter : NO_FILTER, alone };
  const count = useMemo(() => right ? pickedDays(pick).reduce((n, d) => n + d.list.length, 0) : 0, [right, from, to, some, posts, zone, filter]);
  const cut = right && Number.isFinite(since) && from <= dayIn(since, zone);
  useEffect(() => { if (cut) onBack?.(from); }, [cut, from]);
  const calm = () => { setSaid(""); setProblem(null); };
  const copy = async () => { calm(); try { await navigator.clipboard.writeText(pickedText(pick, "text")); setSaid("Copied."); } catch { setProblem("Could not copy the check-ins. Save them as a file instead."); } };
  const save = () => { calm(); if (saveMarkdown(`Check-ins ${from}${from === to ? "" : ` to ${to}`}.md`, pickedText(pick, "markdown"))) setSaid("Saved as a file."); else setProblem("The file could not be saved."); };
  return <Dialog title="Copy or save check-ins" sub="With the day, the health and the words of each." width={460} onClose={onClose} footer={<>
    <span class="muted lab-small roundup-said" role="status">{said}</span>
    <Button disabled={!count || reading} onClick={() => void copy()}>Copy as text</Button><Button kind="primary" icon="download" disabled={!count || reading} onClick={save}>Save as a file</Button></>}>
    <div class="cal-save">
      <div class="cal-save-days"><Field label="From" type="date" value={from} onInput={v => { calm(); setFrom(v); }} /><Field label="To" type="date" value={to} onInput={v => { calm(); setTo(v); }} /></div>
      {isFiltering(filter) && <Checkbox checked={some} onChange={v => { calm(); setSome(v); }} label="Only what the filter shows" />}
      <p role="status">{reading ? "Reading earlier check-ins…" : !right ? "Choose a first day, and a last day that is not before it." : count ? `${count} ${count === 1 ? "check-in" : "check-ins"} on these days.` : "No check-ins on these days."}</p>
      {cut && !reading && <p class="muted lab-small">{`Check-ins from before ${dateOf(dayIn(since, zone), today)} are not loaded, so they are left out.`}</p>}
      <ErrorNote error={problem} />
    </div>
  </Dialog>;
}
