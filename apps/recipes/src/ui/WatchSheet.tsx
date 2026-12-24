// "Tell me when this page changes": the page, what to look for, how often, and Start. Opened from the Browser's menu with the page
// filled in, from Recipes' own menus, and from a watched page's row to change it. The first look happens on the press, so the
// person sees right away whether Mini can read the page and what it found.
import { Button, Field, Icon, Radio, Segmented, Sheet, Spinner, TimeField } from "@mini/kit";
import { Fragment } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Routine, deviceTzOffset, formatWhen, nextRuns } from "../core";
import { cleanWords, MAX_WATCHED, OFTEN, oftenOf, type Often, type PageWatch, pageFrom, siteName, type WatchLook, watchOf } from "../pageWatch";
import { type RoutineRow, api, explain } from "./api";
import { useHeld } from "./drafts";
import { focusFell } from "./focus";
import { useActiveSheet } from "./scheduleFields";
import { openPage, saveWatch, stopWatch, watchRoutine } from "./watches";
import "./watch.css";

const LOOKS: { value: WatchLook; label: string }[] = [
  { value: "any", label: "Anything changes" },
  { value: "appears", label: "A word or phrase appears" },
  { value: "gone", label: "A word or phrase goes away" },
];

interface Done { line: string; ok: boolean }

export function WatchSheet({ routine: opening, page, watched: count, words: askWords = false, onClose, onSaved, onHeld }: {
  routine?: RoutineRow; page?: { url: string; title: string };
  /** How many pages are watched already, this one not counted. */
  watched: number;
  /** It opened to choose a word (the page changes too often): start there. */
  words?: boolean; onClose: () => void; onSaved: () => unknown; onHeld?: (held: boolean) => void;
}) {
  // As it was when the sheet opened: starting a watch lists it, and the sheet is still the one for the page as it was given.
  const [routine] = useState(opening), [watched] = useState(count);
  const given = routine ? { url: routine.inputs.url ?? "", title: routine.label } : page;
  const [url, setUrl] = useState(given?.url ?? "");
  const [look, setLook] = useState<WatchLook>(askWords && routine?.watch?.look === "any" ? "appears" : routine?.watch?.look ?? "any");
  const [words, setWords] = useState(routine?.watch?.words ?? "");
  // A schedule made elsewhere is kept, unless it asks for the page more than once an hour.
  const kept = routine && !oftenOf(routine.schedule) && routine.schedule.kind !== "minutes" ? routine.schedule : undefined;
  const [often, setOften] = useState<Often | "kept">(kept ? "kept" : oftenOf(routine?.schedule) ?? "hour");
  const [at, setAt] = useState(routine?.schedule.at ?? "09:00");
  const [phase, setPhase] = useState<"form" | "looking" | "done">("form");
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saved = useRef<RoutineRow | undefined>(routine);
  const composing = useRef(false);
  const { active, close } = useActiveSheet(onClose);
  const asked = JSON.stringify([url, look, look === "any" ? "" : words, often, at]);
  const [opened] = useState(asked);
  useHeld(phase === "looking" || (phase === "form" && asked !== opened), onHeld);

  const body = useRef<HTMLDivElement>(null);
  // "A word or phrase" pressed, or sent here to choose one: the field is where to go on. The arrow keys only move between the choices.
  const byPointer = useRef(false), goToWords = useRef(askWords);
  const toWords = () => body.current?.querySelector<HTMLInputElement>(".rc-watch-words input")?.focus();
  useLayoutEffect(() => {
    if (!goToWords.current || look === "any") return;
    goToWords.current = false;
    // After the press is over: a press on the choice's label ends by focusing the choice itself.
    const t = setTimeout(toWords, 0);
    return () => clearTimeout(t);
  }, [look]);
  // The form went with the press: focus goes to what is said instead, not to a button, so a held Enter closes nothing.
  useLayoutEffect(() => { if (phase === "looking" && focusFell()) body.current?.focus({ preventScroll: true });
  }, [phase]);

  const full = !routine && watched >= MAX_WATCHED;
  const start = async () => {
    if (phase !== "form" || composing.current) return;
    setError(null);
    const p = pageFrom({ url: url.trim(), title: given?.title ?? "" });
    if (!p) { setError("Give the page’s full address, starting with https://"); return; }
    const phrase = cleanWords(words);
    if (look !== "any" && !phrase) { setError("Say which word or phrase to look for."); toWords(); return; }
    if (often === "day" && !/^\d{2}:\d{2}$/.test(at)) { setError("Choose a time of day."); return; }
    const title = p.title && p.url === given?.url ? p.title : siteName(p.url);
    const watch: PageWatch = { title, look, ...(look === "any" ? {} : { words: phrase }) };
    setPhase("looking");
    let r: Routine;
    try {
      if (!saved.current) {
        // As the list is now, not as it was when the sheet opened: no second watch of one page, and no more than the bound.
        const there = (await api.routines()).filter((x) => watchOf(x));
        saved.current = there.find((x) => x.inputs.url === p.url);
        if (!saved.current && there.length >= MAX_WATCHED) throw new Error(`You watch ${MAX_WATCHED} pages already. Stop one before you add another.`);
      }
      r = watchRoutine({ url: p.url, watch, often, at }, saved.current);
      await saveWatch(r, saved.current);
      saved.current = { ...r, history: saved.current?.history ?? [] };
      void onSaved();
    } catch (e) { if (active.current) { setError(explain(e)); setPhase("form"); } return; }
    let result: Done;
    try {
      const out = await api.runNow(r.id);
      result = out.record ? { line: out.record.summary, ok: out.record.status === "ok" } : { line: "The first look is under way. The list shows how it went.", ok: true };
    } catch (e) { result = { line: `The first look did not finish: ${explain(e)}`, ok: false }; }
    void onSaved();
    if (!active.current) return;
    setDone(result);
    setPhase("done");
  };
  const stop = async () => { if (!saved.current) return; try { await stopWatch(saved.current); void onSaved(); close(); } catch (e) { setError(explain(e)); } };

  const schedule = saved.current?.schedule;
  const tz = deviceTzOffset();
  const next = schedule && (nextRuns(schedule, saved.current?.tzOffsetMinutes ?? tz, Date.now(), 1)[0] ?? (schedule.kind === "hours" ? Date.now() + Number(schedule.every) * 3_600_000 : undefined));
  const title = given?.title || (url ? siteName(url) : "");

  if (phase !== "form") {
    const busy = phase === "looking";
    return (
      <Sheet title={routine ? "Watched page" : "Watching this page"} sub={title} width={420} onClose={close} label="Tell me when this page changes"
        footer={<>
          {!busy && !routine && <Button kind="ghost" onClick={() => void stop()}>Stop watching</Button>}
          <span style={{ flex: 1 }} />
          {page && !routine && <Button onClick={() => { openPage(url); close(); }}>Back to the page</Button>}
          <Button kind="primary" onClick={close}>{busy ? "Close" : "Done"}</Button>
        </>}>
        <div ref={body} class="rc-watch-done" role="status" tabIndex={-1}>
          <span class={`rc-tile${busy || done?.ok ? "" : " missing"}`}>{busy ? <Spinner /> : <Icon name={done?.ok ? "check" : "warn"} size={14} />}</span>
          <div>
            <div class="t">{busy ? "Looking at the page now…" : done?.line}</div>
            <div class="rc-sub">{busy ? "Mini may ask you to let Recipes open the page. You can close this; the watch is saved." : next ? `${done?.ok ? "Next look" : "It tries again"} ${formatWhen(next, tz, Date.now()).replace(/^T/, "t")}. You find it under Routines in Recipes.` : "You find it under Routines in Recipes."}</div>
          </div>
        </div>
        {error && <div class="rc-err" role="alert">{error}</div>}
      </Sheet>
    );
  }

  return (
    <Sheet title="Tell me when this page changes" sub={given ? `${title}${page && routine ? " · you watch this page already" : ""}` : "Mini looks at the page for you and tells you."} width={420} onClose={close} label="Tell me when this page changes"
      footer={<>
        <span style={{ flex: 1 }} />
        <Button onClick={close}>Cancel</Button>
        <Button kind="primary" onClick={() => void start()} disabled={full}>{routine ? "Save" : "Start watching"}</Button>
      </>}>
      <div ref={body} class="rc-watch">
        {given ? <div class="rc-watch-page"><Icon name="globe" size={14} /><span title={url}>{siteName(url)}</span></div>
          : <Field label="Page address" type="url" icon="link" value={url} onInput={setUrl} placeholder="https://…" />}
        {full && <div class="rc-err" role="alert">You watch {MAX_WATCHED} pages already. Stop one before you add another.</div>}
        <fieldset class="rc-watch-look" onPointerDown={() => { byPointer.current = true; }} onKeyDown={() => { byPointer.current = false; }}>
          <legend class="lbl">Tell me when</legend>
          {LOOKS.map((l) => <Fragment key={l.value}>
            <Radio name="watch-look" checked={look === l.value} label={l.label} onChange={() => { setLook(l.value); goToWords.current = byPointer.current && l.value !== "any"; }} />
            {l.value !== "any" && look === l.value && (
              <div class="rc-watch-words">
                <Field ariaLabel="Word or phrase" value={words} onInput={setWords} placeholder={look === "appears" ? "For example: In stock" : "For example: Sold out"} onEnter={() => void start()}
                  onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(t) => { composing.current = false; setWords(t); }}
                  hint="As the page writes it. Capital letters don’t matter." />
              </div>
            )}
          </Fragment>)}
        </fieldset>
        <div>
          <div class="lbl">How often</div>
          <Segmented<Often | "kept"> kind="choice" label="How often" value={often} onChange={setOften} items={[...OFTEN, ...(kept ? [{ value: "kept" as const, label: "As it is now" }] : [])]} />
        </div>
        {often === "day" && <TimeField label="At" value={at} onInput={setAt} />}
        <p class="rc-sub">Mini looks at the page by itself while Mini is open, also with the Browser closed. If Mini was closed, it goes on when you open it again. It sees what a visitor sees, without your sign-in.</p>
        <details class="rc-more">
          <summary>What counts as a change</summary>
          <div class="rc-more-body rc-sub">
            <p>Clocks, dates, counters and adverts that differ at every visit are left out, and Mini looks twice before it tells you. Something that goes back and forth is told once each way.</p>
            <p>If the page still changes almost every time, Mini stops and asks for a word to look for.</p>
            <p>Looks are left out while another workspace or project is open. The page’s text stays on this device and goes when you stop watching.</p>
          </div>
        </details>
        {error && <div class="rc-err" role="alert">{error}</div>}
      </div>
    </Sheet>
  );
}

