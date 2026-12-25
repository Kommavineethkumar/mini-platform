import { Banner, Button, EmptyPanel, Icon, IconButton, MenuItem, MenuSep, Select, Skeleton, ToastStack } from "@mini/kit";
import { useCallback, useEffect, useReducer, useRef, useState } from "preact/hooks";
import { labelOf, nameFor } from "../core/address";
import { looksLikeCurl, writeCurl } from "../core/curl";
import { statusWords } from "../core/checks";
import { plainOptions } from "../core/request";
import { type Outcome, list } from "../core/run";
import type { Answer, Req } from "../core/types";
import { namesOfAll } from "../core/values";
import { explain } from "../host";
import { DRAFT, type Tests } from "../model";
import { AnswerView } from "./Answer";
import { Checks } from "./Checks";
import { CompareView } from "./Compare";
import { OpenDialog, PagePicker, SaveDialog, ValuesSheet } from "./Dialogs";
import { NoAnswer } from "./NoAnswer";
import { PageView } from "./PageView";
import { PretendView } from "./Pretend";
import { type Panel, RequestBar } from "./RequestBar";
import { RowBar } from "./Rows";
import { RunView } from "./RunView";
import { Side } from "./Side";
import { More, useCame, useWidth } from "./parts";

type Open = { kind: "values" } | { kind: "file" } | { kind: "save"; id: string } | { kind: "pages"; to?: string } | null;

/** Follows the model: every change draws again. */
export function useTests(m: Tests): void {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => m.subscribe(() => draw(0)), [m]);
}

export function App({ m }: { m: Tests }) {
  useTests(m);
  const root = useRef<HTMLDivElement>(null), width = useWidth(root), narrow = width < 640, [inside, setInside] = useState(false), [dialog, setDialog] = useState<Open>(null);
  const { state } = m, at = state.view === "request" ? m.find() : undefined, set = m.setOf(), draft = state.set === DRAFT;
  useEffect(() => { m.host.title("Tests", state.view !== "request" ? set?.name : at ? labelOf(at.req) : undefined); }, [m, state.view, set?.name, at?.req.name, at?.req.url]);
  useEffect(() => { if (draft) setInside(true); }, [draft]);
  // Send from anywhere in the view, whatever has the keyboard.
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || document.querySelector('[role="dialog"]')) return; const id = m.state.request; if (m.state.view === "request" && id) { e.preventDefault(); void m.send(id); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [m]);
  const open = useCallback(() => setInside(true), []);
  // On a narrow pane the list and the request take turns, and the keyboard goes along.
  const turned = useRef(inside);
  useEffect(() => { if (narrow && turned.current !== inside) { const to = (sel: string) => root.current?.querySelector<HTMLElement>(sel); (inside ? to(".ts-back button") : to('.ts-side [aria-current="page"]') ?? to(".ts-side button"))?.focus(); } turned.current = inside; }, [inside, narrow]);

  // The first tests take the place of the page that offered them, and the other way round: the keyboard goes along.
  const empty = state.sets.length === 0, wasEmpty = useRef<boolean | null>(null), ready = state.ready;
  useEffect(() => {
    if (!ready) return;
    const was = wasEmpty.current;
    wasEmpty.current = empty;
    if (was === null || was === empty || (document.activeElement && document.activeElement !== document.body)) return;
    for (const q of empty ? ["textarea"] : ['.ts-side [aria-current="page"]', ".ts-back button", ".ts-side button"]) { const to = root.current?.querySelector<HTMLElement>(q); if (to) { to.focus(); return; } }
  }, [empty, ready]);

  if (state.error) return <div class="ts ts-alone" ref={root}><EmptyPanel icon="warn" title="Your tests could not be opened" action={{ label: "Try again", onClick: () => void m.load() }}>{state.error}</EmptyPanel></div>;
  if (!state.ready) return <div class="ts ts-alone ts-loading" ref={root} role="status" aria-label="Opening your tests"><Skeleton width="100%" height={40} radius={12} /><Skeleton width="60%" height={14} /><Skeleton width="80%" height={14} /></div>;
  const main = empty ? <Hero m={m} onOpenFile={() => setDialog({ kind: "file" })} /> : (
    <main class="ts-main">
      {narrow && <div class="ts-back"><Button kind="ghost" size="sm" icon="left" onClick={() => setInside(false)}>All tests</Button></div>}
      {state.saveError && <Banner tone="danger" action={<Button size="sm" onClick={() => void m.flush()}>Try again</Button>}>{state.saveError}</Banner>}
      {state.view === "compare" && set && state.labs.compare ? <CompareView key={set.id} m={m} set={set} values={() => setDialog({ kind: "values" })} /> : state.view === "pretend" && set && state.labs.pretend ? <PretendView key={set.id} m={m} set={set} side={width >= 1080} /> : state.view !== "request" && set ? <RunView key={set.id} m={m} set={set} side={width >= 1080} /> : at?.req.page ? <PageView key={at.req.id} m={m} req={at.req} page={at.req.page} outcome={state.outcomes[at.req.id]} narrow={narrow} /> : at ? <RequestView key={at.req.id} m={m} side={width >= 1080} req={at.req} outcome={state.outcomes[at.req.id]} dialogs={{ values: () => setDialog({ kind: "values" }) }} />
        : <EmptyPanel icon="send" title="Nothing open" action={{ label: "New request", onClick: () => m.blank() }}>Choose a request from the list, or start a new one.</EmptyPanel>}
    </main>
  );
  return (
    <div class="ts" ref={root} data-narrow={narrow ? "" : undefined}>
      {!empty && (!narrow || !inside) && <Side m={m} onOpen={open} dialogs={{ open: () => setDialog({ kind: "file" }), save: (id) => setDialog({ kind: "save", id }), values: () => setDialog({ kind: "values" }), pages: (to) => setDialog({ kind: "pages", to }) }} />}
      {(empty || !narrow || inside) && main}
      {dialog?.kind === "values" && <ValuesSheet m={m} onClose={() => setDialog(null)} />}
      {dialog?.kind === "file" && <OpenDialog m={m} onClose={() => { setDialog(null); if (m.state.sets.length) setInside(true); }} />}
      {dialog?.kind === "pages" && <PagePicker m={m} to={dialog.to} onDone={() => { setDialog(null); setInside(true); }} onClose={() => setDialog(null)} />}
      {dialog?.kind === "save" && <SaveDialog m={m} id={dialog.id} onClose={() => setDialog(null)} />}
      <ToastStack label="Tests" center pauseOnHover items={state.toast ? [{ id: state.toast.id, text: state.toast.text, duration: state.toast.undo ? 8000 : 3500, ...(state.toast.bad ? { kind: "danger" as const, icon: "warn" } : { icon: "check" }), ...(state.toast.undo ? { actions: [{ label: "Undo", run: () => { const { undo } = state.toast ?? {}; m.hush(); undo?.(); } }] } : {}) }] : []} onDismiss={() => m.hush()} />
    </div>
  );
}

function RequestView({ m, req, outcome, side, dialogs }: { m: Tests; req: Req; outcome?: Outcome; side: boolean; dialogs: { values: () => void } }) {
  const at = m.find(req.id), [panel, setPanel] = useState<Panel | null>(null), [fresh, setFresh] = useState<string | undefined>(), { values } = m.state;
  const answered = outcome?.answer ? (outcome as Outcome & { answer: Answer }) : undefined, sending = m.state.sending[req.id] !== undefined;
  const good = answered ? req.checks.filter((c) => answered.checks.find((r) => r.id === c.id)?.ok).length : 0, bad = req.checks.length - good;
  const said = useCame(sending, answered?.answer, answered ? `Answer: ${answered.answer.status} ${statusWords(answered.answer.status)}.${!req.checks.length ? "" : bad ? ` ${bad} of ${req.checks.length} ${req.checks.length === 1 ? "check" : "checks"} failed.` : " Every check holds."}` : "");
  if (!at) return null;
  const draft = at.set.id === DRAFT, uses = namesOfAll(at.set).length > 0 || values.sets.some((s) => s.values.length) || Object.keys(m.state.kept).length > 0;
  // Whoever filled it in may have named a value of the person's, so the ones that would really go are said.
  const sends = draft ? namesOfAll(at.set).filter((n) => m.look(n)) : [], notes = draft ? m.state.notes[req.id] ?? [] : [];
  const copy = async () => { try { await m.host.copy(writeCurl(req, m.look)); m.say("Copied as curl, with a gap where a key goes"); } catch (e) { m.say(explain(e), undefined, true); } };
  // Nothing was ever sent from this collection, and nothing is there to hold yet.
  const first = !outcome && !Object.keys(m.state.books[at.set.id]?.last ?? {}).length && at.set.requests.every((r) => !r.checks.length && !r.keeps.length && !m.state.outcomes[r.id]);
  const checks = <Checks m={m} req={req} outcome={outcome} fresh={fresh} onFresh={setFresh} />;
  return (
    <>
      <header class="ts-head">
        <input class="ts-title" value={req.name} placeholder={nameFor(req.url)} aria-label="Request name" spellcheck={false} onInput={(e) => m.change(req.id, (r) => ({ ...r, name: e.currentTarget.value.slice(0, 120) }))} onKeyDown={(e) => { if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) e.currentTarget.blur(); }} />
        {values.sets.length > 1 && <Select ariaLabel="Values in use" width={150} value={m.activeSet()?.id ?? ""} options={values.sets.map((s) => ({ value: s.id, label: s.name || "Set without a name" }))} onChange={(active) => m.changeValues((v) => ({ ...v, active }))} />}
        {uses && (values.sets.length > 1 ? <IconButton icon="tag" label="Values" onClick={dialogs.values} /> : <Button kind="ghost" icon="tag" onClick={dialogs.values}>Values</Button>)}
        <More label="More for this request">{(close) => <>
          <MenuItem icon="code" onClick={() => { close(); void copy(); }}>Copy as curl</MenuItem>
          {!draft && <MenuItem icon="copy" onClick={() => { close(); m.duplicate(req.id); }}>Duplicate</MenuItem>}
          {!uses && <MenuItem icon="tag" onClick={() => { close(); dialogs.values(); }}>Values…</MenuItem>}
          {plainOptions(req.options) && <MenuItem icon="sliders" onClick={() => { close(); setPanel("options"); }}>Options</MenuItem>}
          {!draft && <><MenuSep /><MenuItem icon="trash" danger onClick={() => { close(); m.remove(req.id); }}>Delete</MenuItem></>}
        </>}</More>
        <p class="sr-only" role="status">{said}</p>
      </header>
      <RowBar m={m} />
      {draft && <Banner tone="info" icon="edit" title="Filled in for you." action={<><Button size="sm" onClick={() => m.dropDraft()}>Discard</Button><Button size="sm" onClick={() => m.keepDraft()}>Save it</Button></>}>Look it over before you send it. {sends.length ? `It would send your ${list(sends)}. ` : ""}Nothing was sent or saved.{notes.length > 0 && <ul class="ts-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}</Banner>}
      <RequestBar m={m} req={req} set={at.set} outcome={outcome} panel={panel} setPanel={setPanel} />
      {/* One sheet under the request holds the answer and what has to hold of it, side by side when there is room. */}
      <div class="ts-below" data-side={side ? "" : undefined} data-sending={sending ? "" : undefined}>
        {answered ? <AnswerView m={m} req={req} outcome={answered} onMade={setFresh} side={checks} />
          : outcome?.state === "error" && !sending ? <NoAnswer m={m} req={req} outcome={outcome} side={req.checks.length || req.keeps.length ? checks : null} open={setPanel} />
          : first && !sending ? <Waits /> : <section class="ts-sheet ts-idle" aria-label="Answer">{checks}<p>{sending ? "On its way." : "Press Send to see the answer here."}</p></section>}
      </div>
    </>
  );
}

/** Before the first answer: what will happen here, drawn as the three steps it is. */
function Waits() {
  return (
    <ol class="ts-sheet ts-idle ts-waits" aria-label="How it works">
      <li><Icon name="send" size={16} /><span><b>Send</b> the request and read the answer here.</span></li>
      <li><Icon name="check" size={16} /><span><b>Press a value</b> to check that it stays that way.</span></li>
      <li><Icon name="play" size={16} /><span><b>Run all</b> to hold the whole set to it again.</span></li>
    </ol>
  );
}

function Hero({ m, onOpenFile }: { m: Tests; onOpenFile: () => void }) {
  const [text, setText] = useState(""), [error, setError] = useState(""), curl = looksLikeCurl(text);
  const go = (t = text) => {
    if (!t.trim()) { setError("Paste an address like api.example.com/orders, or a curl command."); return; }
    const r = m.fromText(t);
    if ("error" in r) { setError(r.error); return; }
    const id = m.add(r.req);
    m.noteDown(id, r.notes);
    // A command can change something on a server, so it is shown before it is sent. A plain address is only read.
    if (!looksLikeCurl(t)) void m.send(id);
  };
  return (
    <main class="ts-hero">
      <div class="ts-hero-in">
        <h1>What would you like to test?</h1>
        <form class="ts-line ts-line-big" onSubmit={(e) => { e.preventDefault(); go(); }}>
          <textarea class="ts-address" rows={1} value={text} aria-label="Address, or a curl command" aria-invalid={error ? true : undefined} aria-describedby="ts-hero-sub" placeholder="Paste an address or a curl command" spellcheck={false} autocapitalize="off" autocorrect="off" ref={(el) => { if (el && !el.dataset.on) { el.dataset.on = "1"; el.focus(); } }}
            onInput={(e) => { setText(e.currentTarget.value); setError(""); }} onPaste={(e) => { const t = e.clipboardData?.getData("text") ?? ""; if (!text && looksLikeCurl(t)) { e.preventDefault(); setText(t); go(t); } }} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } }} />
          <Button kind="primary" size="lg" type="submit" icon={curl ? undefined : "send"}>{curl ? "Open request" : "Send"}</Button>
        </form>
        <p id="ts-hero-sub" class={error ? "ts-hero-bad" : "muted"} role={error ? "alert" : undefined}>{error || "For people who build websites and apps. Send a request, turn what comes back into checks, and run them again whenever you like."}</p>
        <div class="ts-hero-or">
          <button type="button" class="ts-card" onClick={() => m.addPractice()}><Icon name="play" size={18} /><span><b>Try it on a tea shop</b><span>Four ready requests, answered inside this app. No internet needed.</span></span></button>
          <button type="button" class="ts-card" onClick={onOpenFile}><Icon name="upload" size={18} /><span><b>Open a collection file</b><span>From Tests, or exported from Postman.</span></span></button>
        </div>
      </div>
    </main>
  );
}
