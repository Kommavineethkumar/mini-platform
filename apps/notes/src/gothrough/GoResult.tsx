// The end of a list: how it went, what was wrong and what was said, and where the result goes. Then what was done, with its Undo.
import { Button, Checkbox, ErrorNote, Icon, LinkButton, RadioGroup } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { Announce } from "../ui/types";
import { answersOn, beforeWords, lastTime, spentWords, tallyOf, tallyWords, type Going, type List, type Run, type Verdict } from "./model";

export type Into = "own" | "under" | "tick";
export interface Written { into: Into; /** The result's own note. */ note?: { id: string; title: string } }

export interface ResultProps {
  /** Where the last result of this list went. */
  into: Into;
  /** This note can be changed here: the result can go in it, and its to-dos can be ticked. */
  canChange: boolean;
  /** Who can read a new note made here, when others can. */
  readers: string | null;
  /** Answers why not in words, or null when it is done. */
  onWrite: (into: Into, fix: boolean) => Promise<string | null>;
  onFinish: () => void; onSteps: () => void;
  written: Written | null;
  onOpen: () => void; onUndo: () => Promise<string | null>; onClose: () => void;
}

/** The most steps a part of the result shows at once. */
const ROWS_MOST = 6;
const count = (n: number) => (n === 1 ? "1 step" : `${n} steps`);

export function GoResult({ list, going, runs, announce, into: last, canChange, readers, onWrite, onFinish, onSteps, written, onOpen, onUndo, onClose }: ResultProps & { list: List; going: Going; runs: readonly Run[]; announce: Announce }) {
  const [picked, setPicked] = useState<Into>(last), [fix, setFix] = useState(true);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [whole, setWhole] = useState<readonly string[]>([]);
  const working = useRef(false);
  const run = async (what: () => Promise<string | null>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true); setError(null);
    try { const why = await what(); setError(why); if (why) announce(why, true); } finally { working.current = false; setBusy(false); }
  };
  if (written) return (
    <div class="go-col go-end">
      <span class="go-mark"><Icon name="check" size={22} /></span>
      <h3>{written.into === "tick" ? "The steps are ticked" : "The result is written"}</h3>
      <p>{written.note && <>In <bdi>{`“${written.note.title}”`}</bdi>. </>}{written.into === "under" && "Under the list in this note. "}{written.into === "tick" ? "What was wrong, skipped or not reached is still open." : "The list stays as it is, ready for next time."}</p>
      <ErrorNote error={error} />
      <div class="go-acts">
        <Button size="lg" kind="primary" class="go-main" onClick={written.note ? onOpen : onClose}>{written.note ? "Open the result" : "Back to the note"}</Button>
        <Button size="lg" busy={busy} onClick={() => void run(onUndo)}>Undo</Button>
        {written.note && <Button size="lg" kind="ghost" onClick={onClose}>Back to the list</Button>}
      </div>
    </div>
  );

  const { by } = answersOn(list.steps, going.answers), t = tallyOf(by), time = spentWords(going.ms), now = Date.now();
  const all = t.done === t.total;
  const into = canChange ? picked : "own";
  const group = (name: string, a: Verdict | undefined, icon: string) => {
    const rows = list.steps.filter((_, i) => by[i]?.a === a);
    if (!rows.length) return null;
    const cut = rows.length > ROWS_MOST + 1 && !whole.includes(name);
    return (
      <section class="go-group">
        <h4><Icon name={icon} size={14} />{name}</h4>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul role="list">
          {(cut ? rows.slice(0, ROWS_MOST) : rows).map((s) => {
            const r = by[list.steps.indexOf(s)]?.r, before = a === "wrong" ? lastTime(s, runs) : null, was = before?.a === "wrong" ? beforeWords(before, now) : null;
            return <li key={`${s.k}${s.s}${s.n}`}><bdi>{s.shown}</bdi>{r && <span class="go-r"><bdi>{r}</bdi></span>}{was && <span class="go-was">{was.when}: <bdi>{was.what}</bdi></span>}</li>;
          })}
        </ul>
        {cut && <LinkButton onClick={() => setWhole([...whole, name])}>{`Show all ${rows.length}`}</LinkButton>}
      </section>
    );
  };
  const choice = (value: Into, name: string, sub: string) => (
    // biome-ignore lint/a11y/useSemanticElements: the choices are drawn as rows with two lines, which the kit's RadioGroup gives the keys of radios
    <button key={value} type="button" role="radio" aria-checked={into === value} class="go-choice" onClick={() => setPicked(value)}>
      <span class="go-dot" aria-hidden="true" /><span>{name}<span class="go-sub">{sub}</span></span>
    </button>
  );
  return (
    <>
      <div class="go-scroll">
        <div class="go-col go-result">
          <div class="go-head">
            <h3>{all ? `All ${count(t.total)} done` : `${t.done} of ${count(t.total)} done`}</h3>
            <p>{[all ? "" : tallyWords(t, false), time && `About ${time}`].filter(Boolean).join(". ")}{(!all || time) && ". "}<LinkButton size="inline" onClick={onSteps}>Back to the steps</LinkButton></p>
          </div>
          {group("Something was wrong", "wrong", "warn")}
          {group("Skipped", "skip", "minus")}
          {group("Not reached", undefined, "clock")}
          <div class="go-where">
            <h4 id="go-where">Keep the result</h4>
            {canChange ? (
              <RadioGroup labelledBy="go-where" class="go-choices">
                {choice("own", "In a note of its own", readers ? `With the date in its title. ${readers}` : "With the date in its title, and a link to the list.")}
                {choice("under", "Under the list in this note", readers ? `The list itself stays as it is. ${readers}` : "The list itself stays as it is, ready for next time.")}
                {choice("tick", "Tick them in the note instead", "For a list you use once.")}
              </RadioGroup>
            ) : <p class="go-alone">It goes into a note of its own, among your own notes. Only you see it.</p>}
            {t.wrong > 0 && into !== "tick" && <Checkbox checked={fix} onChange={setFix} label={t.wrong === 1 ? "Add a to-do to fix what was wrong" : "Add a to-do for each thing that was wrong"} />}
          </div>
        </div>
      </div>
      <div class="go-foot">
        <div class="go-col">
          <ErrorNote error={error} />
          <div class="go-acts">
            <Button size="lg" kind="primary" class="go-main" busy={busy} disabled={into === "tick" && !t.done} onClick={() => void run(() => onWrite(into, fix && t.wrong > 0))}>{into === "tick" ? `Tick ${count(t.done)}` : "Write the result"}</Button>
            <Button size="lg" kind="ghost" onClick={onFinish}>Finish without writing</Button>
          </div>
        </div>
      </div>
    </>
  );
}
