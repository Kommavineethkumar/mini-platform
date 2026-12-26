// "Share when you are free" (Labs, shareFree.ts): a small panel with the person's open times, each with a tick, and the text
// they make. "Copy" puts that text on the clipboard; nothing is sent, saved or written to a schedule.
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Select, Spinner } from "@mini/kit";
import { awaySpans, type Away } from "./away";
import { copyText } from "@mini/kit/src/copyText";
import { keptSpans, type KeptTime } from "./kept";
import { shortLength } from "./lengths";
import { MINUTE, addDays, expandEvents, type Person, type Span, type Stored } from "./model";
import { LEFT_OUT } from "./otherPlaces";
import { ownZone } from "./secondClock";
import { DAYS_AHEAD, SHORTEST, freeGoesBy, freeText, noneOpen, openTimes, timeWords, workingDays, type OnlyMeRead } from "./shareFree";
import type { WorkHours } from "./workHours";

/** The text shows this many lines at once, then scrolls. */
const TEXT_ROWS = 8;

export interface ShareFreeProps {
  stored: Stored[];
  me: Person;
  /** The schedule has been read. Whether the Only me events have been is `onlyMe`. */
  ready: boolean;
  onlyMe: OnlyMeRead;
  /** Their times in other workspaces (Labs, otherPlaces.ts): never offered as free. The copied text holds open times only, so it says nothing of them. */
  also?: readonly Span[] | undefined;
  /** The way to this person's events and back (travel.ts): left out of what is offered, and never said to anybody. */
  travel?: readonly Span[];
  /** The times the team keeps free of meetings (kept.ts): a time to meet is not offered then. */
  kept?: readonly KeptTime[];
  /** Who said they are away, and when (away.ts): this person's own days are not offered. */
  away?: readonly Away[];
  offline: boolean;
  now: number;
  hour12: boolean;
  /** The zone of the Second clock lab, when that is on and set. */
  otherZone: string | undefined;
  /** The person's own working hours (workHours.ts), and the same in words. */
  hours?: WorkHours | undefined;
  hoursWords?: string | undefined;
  onClose: () => void;
}

export function ShareFreeDialog({ stored, me, ready, onlyMe, also, travel, kept, away, offline, now, hour12, otherZone, hours, hoursWords, onClose }: ShareFreeProps) {
  const [count, setCount] = useState<number>(5);
  const [shortest, setShortest] = useState<number>(60);
  // Left out by its end: the start of a time that is open now moves as the clock does, its end does not.
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const [copied, setCopied] = useState<{ text: string; ok: boolean } | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const preview = useRef<HTMLTextAreaElement>(null);
  const [listName, textId] = [useId(), useId()];
  const own = useMemo(ownZone, []);

  const read = ready && onlyMe !== "opening";
  const gone = useMemo(() => awaySpans(away ?? [], [me]).filter((s) => s.end > now), [away, me.id, me.name, now]);
  const awaySoon = gone.some((s) => workingDays(now, count, hours).some((d) => s.start <= d && d < s.end));
  const times = useMemo(() => {
    const days = workingDays(now, count, hours);
    const [first, last] = [days[0], days[days.length - 1]];
    if (!read || first === undefined || last === undefined) return [];
    return openTimes({ occurrences: expandEvents(stored, { start: first, end: addDays(last, 1) }), also: [...(also ?? []), ...(travel ?? []), ...gone], ...(kept ? { kept: keptSpans(kept, { start: first, end: addDays(last, 1) }) } : {}), days, me: onlyMe === "none" ? null : me, shortest, now, hours });
  }, [read, stored, me.id, me.name, onlyMe, also, travel, gone, kept, count, shortest, now, hours]);
  const text = freeText(times.filter((s) => !left.has(s.end)), { own, other: otherZone }, hour12);

  const tick = (end: number, on: boolean) => setLeft((was) => {
    const next = new Set(was);
    if (on) next.delete(end); else next.add(end);
    return next;
  });
  const copy = async () => {
    const ok = await copyText(text, () => alive.current);
    if (!alive.current) return;
    setCopied({ text, ok });
    // Not allowed to copy here: the text is selected, so the person's own copy key takes it.
    if (!ok && preview.current) { preview.current.focus(); preview.current.select(); }
  };
  // Said of the text as it was copied: once it reads otherwise, "Copied" would be wrong.
  const said = copied?.text !== text ? null : copied.ok ? "Copied. Paste it where you want it." : "Mini could not copy it here. The text is selected, so you can copy it yourself.";

  return (
    <Dialog title="Copy my free times" sub="Days and times only, with no titles or people. Nothing is sent." width={460} onClose={onClose}
      footer={<>
        <span class="grow share-said" role="status">{said}</span>
        <Button onClick={onClose}>Close</Button>
        <Button kind="primary" icon="copy" disabled={!text} onClick={() => void copy()}>Copy</Button>
      </>}
    >
      <div class="share-free">
        <div class="share-choose">
          <Select label="Look ahead" value={String(count)} options={DAYS_AHEAD.map((d) => ({ value: String(d), label: `${d} working days` }))} onChange={(v) => setCount(Number(v))} />
          <Select label="Shortest time" value={String(shortest)} options={SHORTEST.map((m) => ({ value: String(m), label: shortLength(m * MINUTE) }))} onChange={(v) => setShortest(Number(v))} />
        </div>
        {!read ? <p class="share-by" role="status"><Spinner /> Reading your events…</p>
          : times.length === 0 ? <p class="share-by" role="status">{noneOpen(count, shortest, now, hour12, !!hours)}</p>
          : <>
              <h3 class="lbl" id={listName}>Times to include</h3>
              <ul class="share-times" aria-labelledby={listName}>
                {times.map((s) => (
                  <li key={s.end}>
                    <Checkbox checked={!left.has(s.end)} onChange={(on) => tick(s.end, on)}
                      label={<span class="share-time"><span>{timeWords(s, hour12)}</span><span class="share-long">{shortLength(s.end - s.start)}</span></span>} />
                  </li>
                ))}
              </ul>
              {text ? <div>
                  <label class="lbl" for={textId}>What is copied</label>
                  <textarea id={textId} class="inp share-text" ref={preview} readOnly rows={Math.min(TEXT_ROWS, text.split("\n").length + 1)} value={text} />
                </div>
                : <p class="share-by">Every time is left out. Tick one to copy it.</p>}
            </>}
        <p class="share-by">{freeGoesBy({ onlyMe, offline, now, hour12, own: hoursWords, kept: !!kept?.length, away: awaySoon })}{also?.length ? ` ${LEFT_OUT}` : ""}</p>
      </div>
    </Dialog>
  );
}
