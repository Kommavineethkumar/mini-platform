// What people ask of an app that a teammate made with the Builder (docs/design/builder-team-apps.md, "Asking for a fix or a change"). Who
// uses the app says what is wrong or what should change, and sees what was asked already. Whoever made it sees the same list with how
// many people use the app, takes an ask to the Builder, and answers. What it keeps and sends is state/appAsksStore.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Bars, Button, Dialog, Empty, ErrorNote, Icon, Segmented, Skeleton, TextArea, Waiting, ago } from "@mini/kit";
import { MAX_ASK, MAX_WHY, isOpen, type AskKind } from "@mini/types/appAsks";
import { useRowMotion } from "../pages/common/hooks";
import { announce } from "../state/announce";
import { appAsksSheet, closeAppAsks } from "../state/appAsksOpen";
import { answerAsk, askApp, askList, askWords, followAsks, loadAsks, placeFor, readAskedApp, takeBack, wantAsk, type AskDraft, type AskedApp, type PlacedAsk } from "../state/appAsksStore";
import { readUse, useWords, type AppUse } from "../state/appUse";
import { nameIn, needNames } from "../state/askedRoom";
import { builderInstalled, changeAskedInBuilder, hasLocalHome } from "../state/builderHook";
import { activeTeamScope } from "../state/itemDiscussions";
import { placeName } from "../state/starters";
import { toast } from "../state/store";
import { LookOnly } from "./LookOnly";
import "./teamSheet.css";
import "./appAsks.css";

export function AppAsksDialog() {
  const it = appAsksSheet.value;
  return it ? <Sheet key={it.appId} appId={it.appId} name={it.name} list={!!it.list} /> : null;
}

/** Answered asks that show before the rest are asked for, and how many of what waits stand under the form. */
const OVER = 5, UNDER_FORM = 3;
const LIST = "list";
const listed = (names: readonly string[]): string => (names.length < 3 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`);
const KINDS: { value: AskKind; label: string }[] = [{ value: "problem", label: "Something is wrong" }, { value: "change", label: "Something should change" }];
/** What was typed, by app, for as long as the window lives. */
const drafts = new Map<string, AskDraft>();

function Sheet({ appId, name: openedAs, list }: { appId: string; name: string; list: boolean }) {
  const [app, setApp] = useState<AskedApp | null>(null), [failed, setFailed] = useState(false), [tries, setTries] = useState(0);
  const [draft, setDraftNow] = useState<AskDraft>(() => drafts.get(appId) ?? { kind: "problem", text: "" }), [form, setForm] = useState<boolean | null>(list ? false : null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>(), [all, setAll] = useState(false);
  /** The ask an answer is being written for. */
  const [answering, setAnswering] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null), go = useRef(""), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    let last = true, stop: (() => void) | undefined;
    setFailed(false);
    readAskedApp(appId, openedAs).then((a) => { if (last) { setApp(a); stop = followAsks(a); } }, () => { if (last) setFailed(true); });
    return () => { last = false; stop?.(); };
  }, [appId, tries]);

  const name = app?.name ?? openedAs, { status, asks } = askList.value, ready = !!app && status !== "loading";
  const who = app?.maker && !app.mine ? app.maker.name : null, place = app ? placeFor(app.places, activeTeamScope.value) : undefined;
  const mayList = !!place?.capabilities.canWrite && !!place.self, mayAsk = !!app && !app.mine && (mayList || !!app.maker) && !!place;
  const asking = form ?? (!!app && !app.mine), showForm = asking && mayAsk;
  // A guest cannot write messages here, so they take the words with them, as when they ask for access (WhoCanSeeDialog.tsx).
  const guest = !!place?.guest;
  const setDraft = (d: Partial<AskDraft>) => { const next = { ...draft, ...d }; setDraftNow(next); setError(undefined); if (next.text.trim()) drafts.set(appId, next); else drafts.delete(appId); };
  const opened = useRef(false);
  useEffect(() => { if (showForm && !opened.current) { opened.current = true; go.current = "textarea"; } if (!showForm) opened.current = false; });
  useEffect(() => { if (go.current && box.current) { const el = go.current === LIST ? box.current : box.current.querySelector<HTMLElement>(go.current); if (el) { go.current = ""; el.focus(); } } });

  for (const p of app?.places ?? []) needNames(p, asks.filter((a) => a.place.key === p.key).flatMap((a) => [a.by, ...a.wants.map((w) => w.by), ...(a.answer ? [a.answer.by] : [])]));
  const run = async (what: () => Promise<unknown>, then = ""): Promise<void> => {
    if (busy || !app) return;
    setBusy(true); setError(undefined);
    try { await what(); go.current = then; void loadAsks(app); } catch (e) { if (live.current) setError((e as Error).message); else toast((e as Error).message, { icon: "warn" }); } finally { if (live.current) setBusy(false); }
  };
  const send = () => run(async () => {
    if (!app) return;
    const { listed: on, told, why } = await askApp(app, place, draft);
    drafts.delete(appId); setDraftNow({ kind: draft.kind, text: "" });
    if (why) toast(`It is on the team's list, but ${who ?? "the maker"} got no message: ${why}`, { icon: "warn" });
    else toast(told ? `${who} has your message` : "It is on the team's list", { icon: "check" });
    if (on) { setForm(false); await loadAsks(app); } else closeAppAsks();
  }, LIST);
  const copy = () => run(async () => {
    if (!app) return;
    try { await navigator.clipboard.writeText(askWords(app, draft)); } catch { throw new Error("Mini could not copy this. Select the words and copy them yourself."); }
    drafts.delete(appId); toast("Copied"); closeAppAsks();
  });
  const back = (a: PlacedAsk) => run(async () => {
    const undo = await takeBack(a);
    toast("Taken off the list", { action: "Undo", undo: true, onAction: () => { undo().then(() => announce("It is back on the list."), (e: Error) => toast(e.message, { icon: "warn" })); } });
  }, LIST);
  const change = (a: PlacedAsk) => run(async () => {
    if (!app) return;
    if (a.answer?.is !== "doing") await answerAsk(app, a, { is: "doing" });
    if (changeAskedInBuilder(appId, a.text, a.id)) closeAppAsks(); else throw new Error("Builder did not open. Try again in a moment.");
  });
  const again = (a: PlacedAsk) => { setError(undefined); setDraftNow({ kind: a.kind, text: a.text, again: a }); setForm(true); };

  const canChange = !!app?.mine && builderInstalled() && hasLocalHome(appId);
  // Under the form: what others ask, so that nobody asks twice, and what became of one's own.
  const shown = showForm ? asks.filter((a) => a.id !== draft.again?.id) : asks, open = shown.filter(isOpen), over = shown.filter((a) => !isOpen(a));
  const some = showForm ? open.slice(0, UNDER_FORM) : open, late = showForm ? over.filter((a) => a.by === a.place.self?.id).slice(0, 1) : all ? over : over.slice(0, OVER), rest = asks.length - some.length - late.length - (showForm && draft.again ? 1 : 0);
  useRowMotion(box, ready ? [...some, ...late].map((a) => a.id) : undefined);
  const several = (app?.places.length ?? 0) > 1;
  const row = (a: PlacedAsk) => <li key={a.id} data-ask={a.id} data-flip-key={a.id}><Ask a={a} app={app as AskedApp} several={several} busy={busy} canChange={canChange} answering={answering === a.id}
    onAnswer={() => { setError(undefined); if (answering === a.id) { setAnswering(null); go.current = `[data-ask="${a.id}"] .ask-answer`; } else setAnswering(a.id); }} onChange={() => void change(a)} onBack={() => void back(a)} onAgain={() => again(a)}
    onWant={(on) => void run(() => wantAsk(a, on))} onTell={(to) => void run(async () => {
      if (!app) return;
      const { told, missed } = await answerAsk(app, a, to);
      setAnswering(null);
      if (missed) toast("The answer is on the list, but not everyone could be sent a message.", { icon: "warn" }); else announce(told ? "Told." : "Kept on the list.");
    }, LIST)} /></li>;

  const title = app?.mine ? `What people ask for in ${name}` : who ? `Tell ${who} about ${name}` : `Ask for something in ${name}`;
  const footer = showForm ? <>
    <Button onClick={() => { if (form) { setForm(false); setError(undefined); go.current = LIST; if (draft.again) setDraft({ text: "", again: undefined }); } else closeAppAsks(); }} disabled={busy}>{form ? "Back" : "Close"}</Button>
    {guest ? <Button kind="primary" disabled={busy || !draft.text.trim()} onClick={() => void copy()}>Copy</Button> : <Button kind="primary" busy={busy} disabled={busy || !draft.text.trim()} onClick={() => void send()}>{draft.again ? "Send again" : "Send"}</Button>}
  </> : <>
    <Button onClick={closeAppAsks} disabled={busy}>Close</Button>
    {mayAsk && ready && <Button kind="primary" onClick={() => { setError(undefined); setForm(true); }}>Ask for something else</Button>}
  </>;

  return (
    <Dialog title={title} width={540} onClose={busy ? undefined : closeAppAsks} footer={footer} {...(showForm ? { typed: draft.again ? draft.text : undefined } : {})}>
      {failed ? <Empty icon="warn" title="Mini could not read what was asked" sub="Check your connection, then try again." action={<Button onClick={() => setTries(tries + 1)}>Try again</Button>} />
        : !app ? <Waiting class="asks" role="status" aria-label={`Reading what people ask for in ${name}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
          : !app.places.length ? <Empty icon="users" title={app.mine ? "Nobody else has this app yet" : "This app is not shared here"} sub={app.mine ? "Share it with your team. What people ask for shows here then." : "Open the workspace that uses it, and ask there."} />
            : (
              <div ref={box} class="asks" tabIndex={-1}>
                {app.mine && <Use app={app} />}
                {showForm && place && (
                  <div class="ask-form">
                    <Segmented kind="choice" label="What it is about" value={draft.kind} onChange={(kind) => setDraft({ kind })} items={KINDS} />
                    <TextArea label={draft.kind === "problem" ? "What happened?" : "What should change?"} rows={3} maxLength={MAX_ASK} value={draft.text} disabled={busy} onInput={(text) => setDraft({ text })}
                      placeholder={draft.kind === "problem" ? "For example: a row I saved is gone after I press Back" : "For example: weeks that start on Sunday"}
                      hint={mayList ? `${who ? `${who} gets this as a message from you, with your version of the app. ` : ""}Everyone in ${placeName(place)} can read it in this list.`
                        : guest ? `Guests cannot write messages here. Copy these words, and send them to ${who} your own way.`
                          : `${who} gets this as a message from you. Your team's list does not show it, because you can only look at ${placeName(place)}.`} />
                  </div>
                )}
                {!mayAsk && !app.mine && place && <LookOnly scope={place}>{`You can look at ${placeName(place)} but not add to this list.`}</LookOnly>}
                <ErrorNote error={error} />
                {status === "failed" && <div class="sheet-old" role="status"><span>{asks.length ? "This list may not be up to date." : "Mini could not read the team's list."}</span><Button size="sm" onClick={() => void loadAsks(app)}>Try again</Button></div>}
                {status === "loading" ? <Waiting role="status" aria-label="Reading the list"><Skeleton width="70%" /></Waiting> : <>
                  {some.length > 0 && <section class="ask-part" aria-labelledby="asks-open"><h3 id="asks-open">{showForm ? "Asked already" : "Waiting"}</h3><ul class="ask-list">{some.map(row)}</ul></section>}
                  {!showForm && !open.length && over.length > 0 && status === "ready" && <p class="ask-line">Nothing is waiting.</p>}
                  {!showForm && !shown.length && status === "ready" && <Empty icon="chat" title="Nobody has asked for anything" sub={app.mine ? "People ask from the app's menu in the sidebar. You get each one as a message too." : undefined} />}
                  {late.length > 0 && <section class="ask-part" aria-labelledby="asks-over"><h3 id="asks-over">{showForm ? "Answered for you" : "Answered"}</h3><ul class="ask-list">{late.map(row)}</ul></section>}
                  {rest > 0 && <Button size="sm" kind="ghost" class="flush asks-rest" onClick={() => { go.current = LIST; if (showForm) { setError(undefined); setForm(false); } else setAll(true); }}>{showForm ? `See all ${asks.length} that were asked` : `Show ${rest} more`}</Button>}
                </>}
              </div>
            )}
    </Dialog>
  );
}

type Tell = { is: "in" } | { is: "no"; why: string };
interface AskProps { a: PlacedAsk; app: AskedApp; several: boolean; busy: boolean; canChange: boolean; answering: boolean; onAnswer: () => void; onChange: () => void; onBack: () => void; onAgain: () => void; onWant: (on: boolean) => void; onTell: (to: Tell) => void }
function Ask({ a, app, several, busy, canChange, answering, onAnswer, onChange, onBack, onAgain, onWant, onTell }: AskProps) {
  const self = a.place.self?.id, own = a.by === self, may = a.place.capabilities.canWrite && !!self, by = own ? "You" : nameIn(a.place, a.by, a.name) || "A teammate";
  const wanted = a.wants.some((w) => w.by === self), others = a.wants.map((w) => (w.by === self ? "You" : nameIn(a.place, w.by, w.name) || "A teammate")), open = isOpen(a), said = a.answer;
  const teller = said && (said.by === self ? "You" : nameIn(a.place, said.by, said.name) || "A teammate");
  const answer = !said ? "" : said.is === "doing" ? `${teller} ${teller === "You" ? "are" : "is"} working on it` : said.is === "in" ? `${a.kind === "problem" ? "Fixed" : "Done"}${said.version ? `, in version ${said.version}` : ""}` : `Not now: ${said.why}`;
  const short = a.text.length > 60 ? `${a.text.slice(0, 59)}…` : a.text;
  return (
    <div class="ask" data-is={said?.is}>
      <Avatar name={by === "You" ? (a.place.self?.name ?? by) : by} size={28} />
      <div class="ask-body">
        <p class="ask-head"><b>{by}</b><span class="ask-kind" data-kind={a.kind}><Icon name={a.kind === "problem" ? "warn" : "wand"} size={12} />{a.kind === "problem" ? "Problem" : "Change"}</span><span>{ago(a.at)}</span>{several && <span>{placeName(a.place)}</span>}{app.mine && a.kind === "problem" && a.version && <span>Version {a.version}</span>}</p>
        <p class="ask-text">{a.text}</p>
        {others.length > 0 && !(others.length === 1 && wanted && open) && <p class="ask-line">{listed(others)} {others.length === 1 && others[0] !== "You" ? "wants" : "want"} this too</p>}
        {answer && <p class="ask-line" data-answer="">{said?.is === "in" && <Icon name="check" size={13} />}{answer}</p>}
        {may && <div class="ask-acts">
          {app.mine && open && canChange && <Button size="sm" disabled={busy} label={`Change this in Builder: ${short}`} title="Opens the app in Builder with these words in its box. Nothing changes before you send them" onClick={onChange}>Change this…</Button>}
          {app.mine && open && <Button size="sm" kind="ghost" class="ask-answer" expanded={answering} disabled={busy} label={`Answer: ${short}`} onClick={onAnswer}>Answer…</Button>}
          {!app.mine && !own && open && <Button size="sm" kind="ghost" pressed={wanted} disabled={busy} label={`I want this too: ${short}`} onClick={() => onWant(!wanted)}>I want this too</Button>}
          {own && open && <Button size="sm" kind="ghost" disabled={busy} label={`Take back: ${short}`} onClick={onBack}>Take back</Button>}
          {!app.mine && own && !open && <Button size="sm" kind="ghost" disabled={busy} label={`${a.kind === "problem" ? "It still happens" : "Ask again"}: ${short}`} onClick={onAgain}>{a.kind === "problem" ? "It still happens…" : "Ask again…"}</Button>}
        </div>}
        {answering && open && <AnswerBox a={a} self={self} by={by} busy={busy} onTell={onTell} />}
      </div>
    </div>
  );
}

function AnswerBox({ a, self, by, busy, onTell }: { a: PlacedAsk; self: string | undefined; by: string; busy: boolean; onTell: (to: Tell) => void }) {
  const [is, setIs] = useState<"in" | "no">("in"), [why, setWhy] = useState(""), ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true }); ref.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  const n = [a.by, ...a.wants.map((w) => w.by)].filter((id) => id !== self).length;
  return (
    <div class="ask-tell" ref={ref}>
      <Segmented kind="choice" label="Your answer" value={is} onChange={setIs} items={[{ value: "in", label: a.kind === "problem" ? "It is fixed" : "It is in the app" }, { value: "no", label: "Not now" }]} />
      {is === "no" && <TextArea label="Why not now?" rows={2} maxLength={MAX_WHY} value={why} disabled={busy} onInput={setWhy} placeholder="For example: after the stock count in May" />}
      <div class="ask-tell-row">
        <Button size="sm" kind="primary" busy={busy} disabled={busy || (is === "no" && !why.trim())} onClick={() => onTell(is === "in" ? { is } : { is, why })}>{n > 1 ? `Tell ${n} people` : n ? `Tell ${by}` : "Save"}</Button>
        {n > 0 && <span>{n > 1 ? "Each gets a message from you." : "As a message from you."}</span>}
      </div>
    </div>
  );
}

/** How many people open it, as numbers. Never who, and the window says so. */
function Use({ app }: { app: AskedApp }) {
  const [use, setUse] = useState<AppUse | null | "old" | undefined>();
  useEffect(() => { let up = true; if (app.shared) readUse(app.account, app.appId).then((u) => { if (up) setUse(u); }, () => { if (up) setUse(undefined); }); return () => { up = false; }; }, [app.appId, app.shared]);
  if (!app.shared) return <p class="ask-line">Mini counts how many people open it once you share it with your team.</p>;
  if (use === undefined || use === null) return null;
  if (use === "old") return <p class="ask-line">Your team's Portal does not count yet how many people open it.</p>;
  const weeks = [...use.weeks].reverse();
  return (
    <section class="ask-use" aria-label="How much it is used">
      {weeks.length > 1 && <Bars values={weeks.map((w) => (w.few ? 1 : w.people))} width={96} height={36} highlight={weeks.length - 1} label={`People each week, for ${weeks.length} weeks`} />}
      <div><p>{useWords(use)}</p><p class="ask-line">Only numbers, never who. You are not counted, and neither is anyone who does not show the team what they have open.</p></div>
    </section>
  );
}
