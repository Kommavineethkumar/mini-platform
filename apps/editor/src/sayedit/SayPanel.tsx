// Change code by saying so (Labs, `labsSayEdit`), the panel over the lines that are meant: one field, a few ready choices, and once
// there is a proposal, Keep and Discard. The lines themselves are drawn in the text (sayField.ts).
import { Button, Icon, IconButton, Kbd, Spinner, formatShortcut } from "@mini/kit";
import { Consent, type ModelHost, NoModel, useModel } from "@mini/kit/src/askModelParts";
import type { ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "preact/hooks";
import { countOf, countWords } from "./change";
import { WORDS_MAX, sentWords } from "./context";
import { CHOICES, type Choice, type Desk, type Session } from "./desk";
import "./sayedit.css";

const KINDS = ["change"] as const;

/** Every open question, each drawn where its lines are. On its own, so that an answer that comes in does not draw the whole Editor. */
export function SayPanels({ desk, host, names }: { desk: Desk; host: ModelHost; names: boolean }) {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => desk.subscribe(() => draw(0)), [desk]);
  return <>
    {desk.all().map((s) => createPortal(<SayPanel key={s.n} s={s} desk={desk} host={host} names={names && s.kind === "change"} lines={desk.linesOf(s)} />, s.host))}
    <span class="ed-problem-said" role="status">{desk.said()}</span>
  </>;
}

export function SayPanel({ s, desk, host, names, lines }: { s: Session; desk: Desk; host: ModelHost; /** What names are defined as goes along. */ names: boolean; /** The lines that are meant, as they stand now. */ lines: { first: number; last: number } | null }) {
  const model = useModel(host, KINDS), ready = model.now.kind === "ready" ? model.now : null;
  const input = useRef<HTMLInputElement>(null), root = useRef<HTMLDivElement>(null), composing = useRef(false);
  /** Asked for before the model was known, or before the yes: it goes as soon as it can. */
  const early = useRef<(() => void) | null>(null), after = useRef<(() => void) | null>(null);
  const [look, setLook] = useState(false);
  const { step } = s, said = s.words.trim(), p = desk.now(s), asking = step.at === "asking";
  // While committing: a letter typed right after the key must reach the field and not the code.
  useLayoutEffect(() => { input.current?.focus({ preventScroll: true }); }, [s.focus]);
  // A button that goes away with the keyboard on it would hand it to the text around the panel, and the next letter with it.
  const had = !!root.current?.contains(document.activeElement);
  useLayoutEffect(() => { if (had && !root.current?.contains(document.activeElement)) input.current?.focus({ preventScroll: true }); });

  const go = (run: (r: NonNullable<typeof ready>["model"]) => void) => {
    if (!ready) { if (model.now.kind === "loading") early.current = () => goNow.current(run); return; }
    const { model: m } = ready;
    if (model.agreed.change) { run(m); return; }
    after.current = () => run(m);
    desk.consent(s);
  };
  const goNow = useRef(go); goNow.current = go;
  useEffect(() => { if (ready) { const f = early.current; early.current = null; f?.(); } }, [!!ready]);
  const press = () => { if (said && !asking && step.at !== "consent") go((m) => void desk.ask(s, m, said)); };
  const choose = (c: Choice) => {
    if (c === "test") { go((m) => void desk.test(s, m)); return; }
    const wrong = c === "fix" ? desk.wrong(s) : "";
    go((m) => void desk.ask(s, m, CHOICES[c].ask, { said: wrong, title: CHOICES[c].label }));
  };
  const again = () => { const words = said || s.asked; if (words) go((m) => void desk.ask(s, m, words)); };

  const chips = (): HTMLButtonElement[] => [...(root.current?.querySelectorAll<HTMLButtonElement>(".say-chips button") ?? [])];
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
    const mod = e.metaKey || e.ctrlKey, take = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === "Escape") { take(); if (!e.repeat) { if (look && step.at !== "asking" && step.at !== "consent") setLook(false); else desk.leave(s); } return; }
    if (e.key === "Enter" && mod && !e.altKey && !e.shiftKey) { take(); if (!e.repeat && step.at === "ready" && !s.stale) desk.keep(s); return; }
    if (mod || e.altKey || e.shiftKey) return;
    if (e.target === input.current) {
      if (e.key === "Enter") { take(); if (!e.repeat) press(); }
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        if (s.proposals.length > 1) { take(); desk.step(s, e.key === "ArrowUp" ? -1 : 1); }
        else if (e.key === "ArrowDown") { const [first] = chips(); if (first) { take(); first.focus(); } }
      }
      return;
    }
    const all = chips(), i = all.indexOf(e.target as HTMLButtonElement);
    if (i < 0) return;
    const to = e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : null;
    if (to === null) return;
    take();
    (all[to] ?? (to < 0 ? input.current : null))?.focus();
  };

  const what = s.kind === "change" ? "What should change?" : "What should be here?", label = p && !s.stale ? "Say it differently" : what;
  const c = p && countOf(p.hunks, p.out), some = !!p && p.out.size < p.hunks.length, wrong = step.at === "words" ? desk.wrong(s) : "";
  const offered: Choice[] = s.kind !== "change" ? [] : [...(wrong ? ["fix" as const] : []), "comment", "simpler", "errors", ...(desk.canTest(s) ? ["test" as const] : [])];
  const place = s.kind === "add" ? "After the last line" : s.kind === "write" ? `At line ${lines?.first ?? ""}` : lines && (lines.first === lines.last ? `Line ${lines.first}` : `Lines ${lines.first} to ${lines.last}`);
  const sent = look ? desk.preview(s, s.words || s.asked) : null;
  useEffect(() => { if (look) void desk.look(s); }, [look]);

  return (
    <div ref={root} class="say-panel" role="dialog" aria-label="Change code by saying so" data-mini-region="say-edit" data-mini-region-label="Change code by saying so" onKeyDown={key}>
      <div class="say-field">
        <Icon name="wand" size={14} />
        <input ref={input} class="inp" type="text" aria-label={label} placeholder={label} maxLength={WORDS_MAX} autocomplete="off" value={s.words} readOnly={asking || step.at === "consent" || !!s.shut}
          onInput={(e) => desk.type(s, e.currentTarget.value)} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(e) => { composing.current = false; desk.type(s, e.currentTarget.value); }} />
        {!!said && !asking && step.at !== "consent" && ready && <Button size="sm" onClick={press}>{p && !s.stale ? "Ask again" : "Ask"}</Button>}
        <IconButton icon="x" size={14} label="Close" onClick={() => desk.discard(s)} />
      </div>

      {s.shut ? <p class="say-line">{s.shut}</p>
        : step.at === "consent" && ready ? (
          <Consent model={model} ready={ready} onNo={() => desk.leaveConsent(s)} onYes={() => { model.agree("change", ready.others.length ? ready.model : undefined); const f = after.current; after.current = null; f?.(); }}>
            <p>{`${ready.model.name} gets your words, ${sentWords({ kind: s.kind === "change" ? "change" : "write", ...(s.subject ? { subject: s.subject } : {}) }, names)}. Values that look like passwords or keys are taken out, and files that may hold some are never sent from.`}</p>
            <p>It answers with new lines, shown next to the old ones. Your file stays as it is until you press Keep.</p>
            <What desk={desk} s={s} words={s.words || s.asked} />
          </Consent>
        ) : s.stale && !asking ? (
          <div class="say-row"><p class="say-line" role="alert">These lines changed since you asked.</p><Button size="sm" kind="primary" disabled={!ready} onClick={again}>Ask again for how they are now</Button><Button size="sm" kind="ghost" onClick={() => desk.discard(s)}>Discard</Button></div>
        ) : asking ? (
          <div class="say-row"><Spinner label="" /><p class="say-line" role="status">{step.lines ? `${step.lines} ${step.lines === 1 ? "line" : "lines"} so far…` : step.slow ? `Still waiting for ${ready?.model.name ?? "your model"}. You can go on typing elsewhere.` : `Asking ${ready?.model.name ?? "your model"}…`}</p>
            {s.stale && <p class="say-line warn" role="alert">You changed these lines after asking.</p>}<span class="grow" /><Button size="sm" onClick={() => desk.leave(s)}>Cancel</Button></div>
        ) : step.at === "failed" ? (
          <div class="say-row"><p class="say-line" role="alert">{step.why}</p><Button size="sm" disabled={!ready || !(said || s.asked)} onClick={again}>Try again</Button>{p && <Button size="sm" kind="ghost" onClick={() => { desk.type(s, ""); }}>Back to the last one</Button>}</div>
        ) : p && c ? (
          <>
            <div class="say-row">
              <Button size="sm" kind="primary" disabled={!some} title="Put it in the text, as one Undo step" onClick={() => desk.keep(s)}>Keep<Kbd silent>{formatShortcut("Mod+Enter")}</Kbd></Button>
              <Button size="sm" onClick={() => desk.discard(s)}>Discard<Kbd silent>esc</Kbd></Button>
              <p class="say-line num" role="status">{countWords(c)}{p.out.size > 0 && some && <span class="say-dim">{`, ${p.out.size} left out`}</span>}</p>
              <span class="grow" />
              {s.proposals.length > 1 && <span class="say-steps"><IconButton icon="up" size={14} label="Earlier proposal" shortcut="ArrowUp" disabled={s.at === 0} onClick={() => desk.step(s, -1)} /><span class="num">{`${s.at + 1} of ${s.proposals.length}`}</span><IconButton icon="down" size={14} label="Later proposal" shortcut="ArrowDown" disabled={s.at === s.proposals.length - 1} onClick={() => desk.step(s, 1)} /></span>}
            </div>
            {p.notes.map((n) => <p key={n} class="say-line warn">{n}</p>)}
            <Foot look={look} onLook={() => setLook(!look)}>{`Written by ${p.model}, so read it before you keep it. “${p.title}”`}</Foot>
          </>
        ) : (
          <>
            {!said && offered.length > 0 && (ready || model.now.kind === "loading") && <Choices>{offered.map((k) => <Button key={k} size="sm" kind="ghost" title={k === "fix" ? wrong : undefined} onClick={() => choose(k)}>{k === "fix" && lines?.first === lines?.last ? "Fix the problem on this line" : CHOICES[k].label}</Button>)}</Choices>}
            <NoModel model={model} host={host} does={s.kind === "change" ? "change these lines for you" : "write here for you"} rest="Everything else here works." />
            {(ready || model.now.kind === "loading") && <Foot look={look} onLook={() => setLook(!look)}>{[place, s.part].filter(Boolean).join(", ")}{ready ? `. Asks ${ready.model.name}` : ""}</Foot>}
          </>
        )}
      {sent && step.at !== "consent" && !s.shut && <Pieces sent={sent} />}
    </div>
  );
}

// biome-ignore lint/a11y/useSemanticElements: a <fieldset> is for the fields of a form
const Choices = ({ children }: { children: ComponentChildren }) => <div class="say-chips" role="group" aria-label="Ready choices">{children}</div>;

const Foot = ({ look, onLook, children }: { look: boolean; onLook(): void; children: ComponentChildren }) => (
  <div class="say-foot"><span class="say-where">{children}</span><button type="button" class="say-look" aria-expanded={look} onClick={onLook}>What is sent</button></div>
);

/** The same, folded, in the question before the first time. */
function What({ desk, s, words }: { desk: Desk; s: Session; words: string }) {
  const [open, setOpen] = useState(false), sent = open ? desk.preview(s, words) : null;
  useEffect(() => { if (open) void desk.look(s); }, [open]);
  return <details class="say-what" onToggle={(e) => setOpen(e.currentTarget.open)}><summary>What is sent</summary>{sent && <Pieces sent={sent} />}</details>;
}

function Pieces({ sent }: { sent: NonNullable<ReturnType<Desk["preview"]>> }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling text must be reachable to be scrolled with the keyboard
    <section class="say-sent" aria-label="What is sent" tabIndex={0}>
      {sent.notes.map((n) => <p key={n}>{n}</p>)}
      {sent.pieces.filter((x) => x.text.trim()).map((x) => <section key={x.title}><h4>{x.title}</h4>{x.code ? <pre>{x.text}</pre> : <p class="said">{x.text}</p>}</section>)}
    </section>
  );
}
