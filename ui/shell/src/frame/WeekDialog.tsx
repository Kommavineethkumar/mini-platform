// How the week went in a workspace or project (docs/design/project-starters.md, "How the week went"): the lines Mini found in the work
// itself, ticked and unticked by a person, with a few words of their own; and the recap as everybody reads it. Nobody but the person
// writing sees the lines before they share it, and none of them says who did what.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Empty, ErrorNote, Select, Skeleton, TextArea, Waiting, agoInline } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { useMoreRows } from "../pages/common/hooks";
import { goalsRead, openGoals } from "../state/goalsStore";
import { placeName, placeWord } from "../state/starters";
import { toast } from "../state/store";
import { PARTS, RECAP_WORDS, chosen, likelyWeek, mergeLines, saysNothing, startOff, tickOf, weekChoices, type Lines, type Part, type Recap } from "../state/weekRecap";
import { closeWeek, dropRecap, readWeek, shareRecap, undoRecap, weekSheet, type KeptRecap, type WeekRead } from "../state/weekRecapStore";
import { WeekLines } from "./WeekLines";
import { ChooseMade, useMade } from "./WeekMade";
import "./week.css";

export function WeekDialog() {
  const it = weekSheet.value;
  return it ? <Sheet key={it.scope.key} scope={it.scope} at={it.week} /> : null;
}

/** What a person has done to a week's lines, kept while they look at another week. */
interface Form { words: string; off: ReadonlySet<string>; /** What they chose of the team's apps, once they did. */ made?: ReadonlySet<string> }
const alike = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((x) => b.has(x));
/** So many lines of a part show at once; the rest is one press away. */
const SHOWN = 6;

function Sheet({ scope, at }: { scope: CollabScope; at?: string }) {
  const place = placeName(scope), word = placeWord(scope), may = scope.capabilities.canWrite, [now] = useState(() => Date.now());
  const [read, setRead] = useState<WeekRead | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [week, setWeek] = useState(at ?? likelyWeek(now)), [forms, setForms] = useState<Record<string, Form>>({}), [edit, setEdit] = useState(false), [all, setAll] = useState<ReadonlySet<Part>>(new Set());
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  const live = useRef(true), box = useRef<HTMLDivElement>(null), go = useRef("");
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const seen = goalsRead.value, writing = Object.keys(forms).length > 0;
  const again = async () => { const r = await readWeek(scope).catch(() => null); if (live.current && r) setRead(r); return r; };
  // A teammate's recap comes in here too, but the lines hold still for whoever is choosing among them. While they are read there is
  // nothing to type in, and focus waits in the footer: it moves to the words once they are here.
  useEffect(() => {
    if (read && writing) return;
    setFailed(false);
    readWeek(scope).then((r) => { if (!live.current) return; if (!read) go.current = "textarea,.week-said h3"; setRead(r); }, () => { if (live.current) setFailed(true); });
  }, [turn, seen]);
  useEffect(() => { const el = go.current ? box.current?.querySelector<HTMLElement>(go.current) : null; if (el) { go.current = ""; el.focus(); } });

  const recap = read?.recaps.find((r) => r.week === week) ?? null, offered = read?.offer(week) ?? null, form = !!read && may && (!recap || edit);
  const lines = offered && mergeLines(recap?.lines ?? null, offered), blank: Form = { words: recap?.words ?? "", off: offered ? startOff(recap?.lines ?? null, offered) : new Set() };
  // What the apps had that week comes a moment later. Beside a recap that is there it starts out unticked, as Mini's lines do.
  const found = useMade(scope, week, null, !form || scope.kind !== "workspace"), usual = new Set(recap ? recap.made : found?.parts.map((p) => p.mark));
  const mine = forms[week] ?? blank, made = mine.made ?? usual, changed = mine.words !== blank.words || !alike(mine.off, blank.off) || !alike(made, usual), says = lines && { words: mine.words, lines: chosen(lines, mine.off), made: [...made] }, nothing = !says || saysNothing(says);
  const missing = [...(read?.missing ?? []), ...(found?.missed ? ["all of your team's apps"] : [])];
  // What stands ticked of the apps is held once somebody writes, so a teammate's recap that comes in does not untick it.
  const change = (next: Partial<Form>) => { setForms({ ...forms, [week]: { ...mine, ...(found && { made }), ...next } }); setError(undefined); };
  const tick = (texts: readonly string[], on: boolean) => { const off = new Set(mine.off); for (const x of texts) if (on) off.delete(x); else off.add(x); change({ off }); };
  const forget = () => { const { [week]: _gone, ...rest } = forms; setForms(rest); };
  const leave = () => { forget(); setEdit(false); setError(undefined); go.current = ".week-said h3"; };

  const act = async (what: () => Promise<KeptRecap>, said: string) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      const kept = await what();
      toast(said, { action: "Undo", undo: true, onAction: () => { void undoRecap(scope, kept).then(again); } });
      await again();
      if (live.current) { forget(); setEdit(false); go.current = ".week-said h3"; }
    } catch (e) {
      const why = (e as Error).message;
      if (!live.current) { toast(why, { icon: "warn" }); return; }
      // What a teammate wrote comes into the form beside what this person has there, so that saving it loses neither.
      const theirs = (await again())?.recaps.find((r) => r.week === week);
      if (!live.current) return;
      if (theirs && theirs.seq !== recap?.seq) change({ made: new Set([...theirs.made, ...made]), ...(theirs.words !== mine.words && { words: [theirs.words, mine.words].filter(Boolean).join("\n\n").slice(0, RECAP_WORDS) }) });
      setError(why); setEdit(true);
    } finally { if (live.current) setBusy(false); }
  };

  const sub = !read ? undefined : form ? "Taken from the work here. Nobody sees it before you share it." : recap ? `Shared by ${recap.by}, ${agoInline(recap.at)}` : undefined;
  return (
    <Dialog class="week" title={`How the week went in ${place}`} sub={sub} width={600} typed={form && changed} onClose={busy ? undefined : closeWeek} footer={<>
      {!writing && !edit && <Button class="week-aside flush" kind="ghost" disabled={busy} onClick={() => { closeWeek(); openGoals(scope); }}>Goals…</Button>}
      {form && recap ? <Button onClick={leave} disabled={busy}>Back</Button> : <Button onClick={closeWeek} disabled={busy}>Close</Button>}
      {read && !form && recap && may && <Button onClick={() => { setEdit(true); go.current = "textarea"; }}>Change it</Button>}
      {form && says && <Button kind="primary" disabled={busy || nothing || (!!recap && !changed)} onClick={() => void act(() => shareRecap(scope, week, says, recap), recap ? "Recap changed" : `Everyone in ${place} can read this recap now`)}>
        {busy ? "Sharing…" : recap ? "Save changes" : "Share recap"}</Button>}
    </>}>
      {!read || !lines ? (failed
        ? <Empty icon="warn" title={`Mini could not read this ${word}`} sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
        : <Waiting class="week-wait" role="status" aria-label={`Reading the week in ${place}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
      ) : (
        <div class="week-body" ref={box}>
          <Select label="Week" value={week} options={weekChoices(read.recaps, now)} disabled={busy} width={220} onChange={(v) => { setWeek(v); setEdit(false); setAll(new Set()); setError(undefined); }} />
          {!form ? (recap
            ? <div class="week-said"><h3 class="sr-only" tabIndex={-1}>The recap</h3><WeekLines recap={recap} scope={scope} /></div>
            : <Empty icon="note" title="No recap of this week yet" sub={`Someone who can change this ${word} can share one.`} />
          ) : <>
            <TextArea label="In your own words" rows={3} value={mine.words} maxLength={RECAP_WORDS} disabled={busy} onInput={(words) => change({ words })} placeholder="What went well, what was hard, what comes next" />
            {PARTS.map(([part, title]) => <Choose key={part} part={part} title={title} lines={lines[part]} off={mine.off} busy={busy} all={all.has(part)} onAll={() => setAll(new Set([...all, part]))} onTick={tick} />)}
            {scope.kind === "workspace" && <ChooseMade read={found} on={made} busy={busy} onTick={(mark, on) => { const next = new Set(made); if (on) next.add(mark); else next.delete(mark); change({ made: next }); }} />}
            {PARTS.every(([p]) => !lines[p].length) && !(scope.kind === "workspace" && (!found || found.parts.length > 0)) && <p class="week-hint">Nothing was finished, decided or planned that week.</p>}
            {missing.length > 0 && <p class="week-hint">Mini could not read {missing.join(" and ")}, so that is left out.</p>}
            {recap && <Button class="week-out" size="sm" kind="ghost" icon="trash" disabled={busy} onClick={() => void act(() => dropRecap(scope, recap as Recap), "Recap taken out")}>Take this recap out</Button>}
          </>}
        </div>
      )}
      <ErrorNote error={error} />
    </Dialog>
  );
}

function Choose({ part, title, lines, off, busy, all, onAll, onTick }: { part: Part; title: string; lines: Lines[Part]; off: ReadonlySet<string>; busy: boolean; all: boolean; onAll: () => void; onTick: (ticks: readonly string[], on: boolean) => void }) {
  const box = useRef<HTMLFieldSetElement>(null);
  // After the name and the line that counts.
  useMoreRows(box, all, SHOWN + 2, ".mini-check");
  if (!lines.length) return null;
  const shown = all || lines.length <= SHOWN + 1 ? lines : lines.slice(0, SHOWN), on = lines.filter((x) => !off.has(tickOf(part, x))).length;
  return (
    <fieldset ref={box} class="week-part" disabled={busy}>
      <legend>{title}</legend>
      {lines.length > 4 && <div class="week-count"><span>{on} of {lines.length} chosen</span>
        <Button size="sm" kind="ghost" label={`${on < lines.length ? "Choose all" : "Choose none"}: ${title}`} disabled={busy} onClick={() => onTick(lines.map((x) => tickOf(part, x)), on < lines.length)}>{on < lines.length ? "Choose all" : "Choose none"}</Button></div>}
      {shown.map((x) => <Checkbox key={x} checked={!off.has(tickOf(part, x))} onChange={(v) => onTick([tickOf(part, x)], v)} label={x} disabled={busy} />)}
      {shown.length < lines.length && <Button class="week-out" size="sm" kind="ghost" label={`Show ${lines.length - shown.length} more: ${title}`} onClick={onAll}>Show {lines.length - shown.length} more</Button>}
    </fieldset>
  );
}
