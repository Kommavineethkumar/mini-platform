// Keep what a walkthrough showed (Labs, `labsWalkNotes`): the line that offers the pages once a live walkthrough is over, and the dialog
// that shows them, each to leave out, before any of them goes to a note, a task or the team's reading list. What a press does is in
// ../walkKept.ts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, BusyButton, Button, Checkbox, Dialog, ErrorNote, Field } from "@mini/kit";
import { isTeamWorkspace } from "@mini/types/workspace";
import { BOARD_TITLE_MAX, openMadeTask } from "../core/boardTask";
import { teamOffer } from "../core/teamPages";
import { KEPT_MAX, pagesTask, pagesWords, teamPlan, type KeptPage, type TeamPlan } from "../core/walkKept";
import { quietToast } from "../live";
import { mini } from "../mini";
import { openTab, useOcclusion } from "../tabActions";
import { teamPages, teamPagesStatus, teamPlace } from "../teamPages";
import { dropKept, pagesToNotes, pagesToTask, pagesToTeam, placeNow, setOff, taskKey, titleOfKept } from "../walkKept";
import { TaskTicks } from "./TaskTicks";
import { OfferTicks, pickedAtFirst } from "./TeamGroupDialog";
import { walkKept, walkKeptOpen, type WalkKept } from "./walkthroughState";
import "./TeamPages.css";
import "./WalkKept.css";

/** Where the person is, also when that changes while this is on screen. */
function usePlace(): string {
  const [at, setAt] = useState(placeNow);
  useEffect(() => { const look = () => setAt(placeNow()); look(); return mini.on("context", look); }, []);
  return at;
}

/** Once the walkthrough is over. In another workspace nothing is said of it: it is back when the person is. */
export function WalkKeptLine() {
  const k = walkKept.value, at = usePlace();
  if (!k?.over || k.at !== at) return null;
  const n = k.pages.length;
  return (
    <Banner class="br-note" layout="bleed" role="status" onDismiss={dropKept} action={<Button size="sm" onClick={() => { walkKeptOpen.value = true; }}>Keep the pages</Button>}>
      {`${pagesWords(n)} ${n === 1 ? "was" : "were"} shown in the walkthrough.`}
    </Banner>
  );
}

export function WalkKeptDialog() {
  const k = walkKept.value, at = usePlace(), here = !!k && k.at === at;
  useEffect(() => { if (!here) walkKeptOpen.value = false; }, [here]);
  return here && walkKeptOpen.value ? <Pages key={k.id} k={k} /> : null;
}

function Pages({ k }: { k: WalkKept }) {
  useOcclusion(true, "walk-kept");
  // As they were when it opened: a page the presenter shares meanwhile does not join what was read here.
  const [pages] = useState(() => k.pages);
  const [step, setStep] = useState<"pages" | "task" | "team">("pages");
  const [title, setTitle] = useState("");
  const [team, setTeam] = useState<{ plan: TeamPlan; picked: ReadonlySet<string>; said?: string }>({ plan: { offers: [], had: 0, left: 0 }, picked: new Set() });
  const [busy, setBusy] = useState(false);
  const [far, setFar] = useState(0);
  const [error, setError] = useState("");
  const pressed = useRef(false), body = useRef<HTMLDivElement>(null), sorry = useRef<HTMLDivElement>(null), shown = useRef(true), first = useRef(true);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
  // The list can be long and scrolled down when the answer comes.
  useEffect(() => { if (error) sorry.current?.scrollIntoView?.({ block: "nearest" }); }, [error]);
  // The button that was pressed is gone with its step, and the keyboard must not be left on the page.
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    const at = body.current;
    (step === "task" ? at?.querySelector<HTMLElement>("input") : at?.closest<HTMLElement>('[role="dialog"]'))?.focus();
  }, [step]);

  const chosen = pages.filter((p) => !k.off.has(p.url)), n = chosen.length;
  const close = () => { if (!pressed.current) walkKeptOpen.value = false; };
  const go = (to: typeof step) => { if (!pressed.current) { setError(""); setStep(to); } };
  /** One thing at a time. An answer that comes when this is gone is said by the Browser's own quiet line. */
  const run = async (act: () => Promise<{ ok: boolean; problem: string }>) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError("");
    const r = await act();
    pressed.current = false;
    if (!shown.current) { if (r.problem) quietToast(r.problem); return; }
    setBusy(false);
    setError(r.problem);
    if (r.ok) setStep("pages");
  };
  const open = (p: KeptPage) => {
    if (pressed.current || !walkKeptOpen.peek()) return;
    walkKeptOpen.value = false;
    openTab(p.url).catch(() => mini.ui.toastError("Couldn’t open that page. Try again."));
  };
  const toNotes = () => {
    if (pressed.current || !n || !walkKeptOpen.peek()) return;
    const problem = pagesToNotes(k, chosen);
    if (problem) setError(problem); else walkKeptOpen.value = false;
  };
  const askTeam = () => { const plan = teamPlan(chosen, teamPages.peek()); setTeam({ plan, picked: pickedAtFirst(plan.offers) }); go("team"); };
  const offers = team.plan.offers.filter((o) => team.picked.has(o.url));
  const toTeam = () => void run(async () => {
    const r = await pagesToTeam(k, offers, team.plan.had, setFar);
    setFar(0);
    // What went is on the list now, so a second press takes up only the rest.
    if (r.sorry) setTeam((t) => ({ plan: teamPlan(chosen, teamPages.peek()), picked: t.picked, said: r.said }));
    return { ok: !r.sorry, problem: r.sorry };
  });

  const wrong = error && <div ref={sorry}><ErrorNote error={error} /></div>;
  const back = <Button disabled={busy} onClick={() => go("pages")}>Back</Button>;

  if (step === "task") {
    const plan = pagesTask(chosen), add = () => { if (plan.fits) void run(async () => { const r = await pagesToTask(k, chosen, title); return { ok: r.sent, problem: r.problem }; }); };
    return (
      <Dialog title="Add as a task" sub={isTeamWorkspace(mini.context) ? "Everyone who sees the board sees this." : "It goes on your board, with a page to tick on each line."} width={440} onClose={close}
        footer={<>{back}<BusyButton kind="primary" icon="kanban" busy={busy} disabled={busy || !n || !plan.fits} onClick={add}>Add task</BusyButton></>}>
        <div ref={body} class="wk">
          {wrong}
          {!plan.fits && <ErrorNote error="These pages are too long for one task. Go back and untick some, or save them to Notes." />}
          <Field label="Title" value={title} onInput={(v) => setTitle(v.slice(0, BOARD_TITLE_MAX))} onEnter={add} disabled={busy} />
          <TaskTicks id="wk-steps" steps={plan.steps.map((s) => <>{s.title} <span class="wk-at muted">{s.url}</span></>)} />
        </div>
      </Dialog>
    );
  }

  if (step === "team") {
    const { plan } = team, tick = (url: string, on: boolean) => setTeam((t) => { const picked = new Set(t.picked); if (on) picked.add(url); else picked.delete(url); return { ...t, picked }; });
    return (
      <Dialog title="Add to team reading list" sub={`Everyone in ${teamPlace.value.name} sees these pages.`} width={440} onClose={close}
        footer={<>{back}{plan.offers.length > 0 && <BusyButton kind="primary" icon="users" busy={busy} disabled={busy || !offers.length} onClick={toTeam}>{offers.length ? `Add ${pagesWords(offers.length)}` : "Add"}</BusyButton>}</>}>
        <div ref={body} class="wk">
          {wrong}
          <p class="wk-say" role="status">{far > 0 ? `Adding page ${far} of ${offers.length}…` : team.said ?? (plan.had > 0 ? `${pagesWords(plan.had)} ${plan.had === 1 ? "is" : "are"} on the list already.` : "")}</p>
          {plan.offers.length > 0 && <OfferTicks offers={plan.offers} picked={team.picked} busy={busy} onTick={tick} />}
          {plan.left > 0 && <p class="muted tg-note">{plan.left === 1 ? "One page is left out: it can’t go on the team reading list." : `${plan.left} pages are left out: they can’t go on the team reading list.`}</p>}
        </div>
      </Dialog>
    );
  }

  const teamCan = teamPagesStatus.value === "ready" && !teamPlace.value.readOnly && pages.some((p) => typeof teamOffer(p) === "object");
  const made = k.task?.made, status = k.said ?? (n === pages.length ? (n === 1 ? "1 page" : `${pagesWords(n)}, in the order they were shown`) : `${n} of ${pagesWords(pages.length)} ticked`);
  return (
    <Dialog title="Pages from this walkthrough" width={480} onClose={close}
      footer={<>
        {teamCan && <Button kind="ghost" disabled={!n} onClick={askTeam}>Add to team reading list</Button>}
        {/* The same pages are a task already, so a second press must not make another. */}
        <Button kind="ghost" disabled={!n || k.task?.of === taskKey(chosen)} onClick={() => { setTitle((t) => t || titleOfKept(k)); go("task"); }}>Add as a task…</Button>
        <Button kind="primary" icon="note" disabled={!n} onClick={toNotes}>Save to Notes</Button>
      </>}>
      <div ref={body} class="wk">
        {wrong}
        <div class="wk-say"><span role="status">{status}</span>{made && <Button size="sm" onClick={() => openMadeTask(made, { place: placeNow, say: (t) => { quietToast(t); }, open: (v) => { walkKeptOpen.value = false; mini.ui.openView(v); } })}>Open the task</Button>}</div>
        <ol class="wk-list" aria-label="Pages that were shown">
          {pages.map((p) => (
            <li key={p.url}>
              <Checkbox checked={!k.off.has(p.url)} onChange={(on) => setOff(k, p.url, !on)} label={<span class="sr-only">Keep {p.title}</span>} />
              <button type="button" class="wk-lnk" title={p.url} onClick={() => open(p)}><span class="tg-ti" dir="auto">{p.title}</span><span class="tg-url muted">{p.url}</span></button>
            </li>
          ))}
        </ol>
        {pages.length >= KEPT_MAX && <p class="muted tg-note">{`Mini keeps the first ${KEPT_MAX} pages of a walkthrough.`}</p>}
      </div>
    </Dialog>
  );
}
