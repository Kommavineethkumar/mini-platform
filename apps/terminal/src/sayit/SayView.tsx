// Labs: Say what you want done. One field at the prompt: what is typed is looked for in the person's own commands and snippets as they
// type, and one press asks their model for a command. The answer is there to be read; "Put at the prompt" types it, and never Enter.
import { Button, Icon, IconButton, Kbd, Spinner, formatShortcut, useFocusScope } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { riskOf } from "../copilot";
import { maskedText } from "../secretCover";
import { REPLY_TOKENS, WORDS_MAX, askFailed, readSuggestion, sayRequest, sentWith, type Suggestion } from "./ask";
import { matchNote, matchesFor, type Match } from "./find";
import { Command, Consent, Frame, NoModel, PaneNote, useAsk, useModel, type Pane } from "./parts";

type Step =
  | { at: "typing" }
  | { at: "consent"; words: string }
  | { at: "asking"; words: string }
  | { at: "ready"; got: Suggestion }
  /** The words that did not get an answer are still in the field, to be sent again. */
  | { at: "failed"; why: string; /** There was an answer, and it is not a command to offer. */ refused?: boolean };

/** What was asked for so far, and the command it led to: "Change it" goes on from there. */
interface Sofar { words: string[]; command: string }

export function SayView({ pane }: { pane: Pane }) {
  const model = useModel(), { ask, cancel } = useAsk();
  const [words, setWords] = useState("");
  const [step, setStep] = useState<Step>({ at: "typing" });
  const [sofar, setSofar] = useState<Sofar | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  /** The answer that is being changed, to go back to. */
  const answer = useRef<Suggestion | null>(null);
  if (step.at === "ready") answer.current = step.got;
  const rest = (): Step => (answer.current ? { at: "ready", got: answer.current } : { at: "typing" });
  useFocusScope(box, { trap: true, restore: false, autofocus: false });
  // Focus while committing: a letter typed right after opening must reach the field.
  useLayoutEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  const shown = !!pane.rect && pane.front, wasShown = useRef(shown);
  useLayoutEffect(() => { if (shown && !wasShown.current) input.current?.focus({ preventScroll: true }); wasShown.current = shown; }, [shown]);

  const refining = !!sofar;
  const matches = useMemo(() => (refining || step.at !== "typing" ? [] : matchesFor(words, { history: pane.history(), snippets: pane.snippets, os: pane.os, shell: pane.shell })), [words, refining, step.at]);
  const ready = model.now.kind === "ready" ? model.now : null, said = words.trim();
  /** The rows under the field: what was found, then the question to the model. */
  const asks = step.at === "typing" && !refining && !!said && (!!ready || model.now.kind === "loading");
  const count = matches.length + (asks ? 1 : 0);
  const first = matches[0]?.all || !asks ? 0 : matches.length;
  const at = count ? Math.min(picked ?? first, count - 1) : -1;

  const edit = (v: string) => { setWords(v); early.current = false; setPicked(null); setNote(null); if (step.at === "failed") setStep(rest()); };
  const use = (m: Match | undefined) => { if (!m) return; const why = pane.put(m.command); if (why) setNote(why); };
  const send = async (text: string) => {
    if (!ready) return;
    setNote(null);
    // Try again goes, and Change it is off, while it asks: the field has the keyboard, so Escape and the next words still work.
    if (box.current?.contains(document.activeElement)) input.current?.focus({ preventScroll: true });
    setStep({ at: "asking", words: text });
    try {
      const answer = await ask(ready.model, sayRequest(text, pane.place(), sofar ?? undefined), REPLY_TOKENS);
      if (answer === null) return;
      const got = readSuggestion(answer);
      if (!got.ok) { setStep({ at: "failed", why: got.why, refused: true }); return; }
      setSofar({ words: [...(sofar?.words ?? []), text], command: got.value.command });
      setWords("");
      setStep({ at: "ready", got: got.value });
    } catch (e) { setStep({ at: "failed", why: askFailed(e, ready.model.name) }); }
  };
  /** Enter came before the model was known: the question goes as soon as it is. */
  const early = useRef(false);
  useEffect(() => { if (ready && early.current) { early.current = false; press(); } }, [!!ready]);
  const press = () => {
    if (!ready && model.now.kind === "loading") early.current = true;
    if (!ready || !said || step.at === "asking" || step.at === "consent") return;
    if (model.agreed.say) void send(said); else setStep({ at: "consent", words: said });
  };
  const back = () => { cancel(); setStep(rest()); input.current?.focus({ preventScroll: true }); };
  const fresh = () => { cancel(); answer.current = null; setSofar(null); setWords(sofar?.words[0] ?? ""); setStep({ at: "typing" }); input.current?.focus({ preventScroll: true }); };

  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      if (step.at === "asking" || step.at === "consent") back(); else pane.onClose();
      return;
    }
    if (e.target !== input.current || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && count) { e.preventDefault(); setPicked((at + (e.key === "ArrowDown" ? 1 : -1) + count) % count); return; }
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (e.repeat) return;
    // With an answer on screen the field changes it; an empty one does nothing, so a second Enter never types unread text.
    if (refining || at < 0 || at >= matches.length) press(); else use(matches[at]);
  };

  const cover = (t: string) => (pane.session.covering ? maskedText(t) : t);
  // The keyboard stays in the field while the model answers, so the answer is said: the command, what it does, and its warning.
  const risk = step.at === "ready" ? riskOf(step.got.command, pane.os) : null;
  const spoken = step.at === "asking" ? `Asking ${ready?.model.name ?? "your model"}…` : step.at === "ready" ? [`The command is “${cover(step.got.command)}”.`, step.got.does, risk && `${risk.level === "danger" ? "Check this one." : "Take care."} ${risk.why}`].filter(Boolean).join(" ") : "";
  const field = (
    <div class="say-field">
      <Icon name="term" size={16} />
      <input ref={input} class="inp" type="text" role={refining ? undefined : "combobox"} aria-expanded={refining ? undefined : count > 0} aria-controls={refining ? undefined : "say-list"} aria-autocomplete={refining ? undefined : "list"}
        aria-activedescendant={!refining && at >= 0 ? `say-${at}` : undefined} aria-label={refining ? "What should be different?" : "What do you want to do?"} placeholder={refining ? "What should be different?" : "What do you want to do?"}
        maxLength={WORDS_MAX} readOnly={step.at === "asking" || step.at === "consent"} autocomplete="off" value={words} onInput={(e) => edit(e.currentTarget.value)}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(e) => { composing.current = false; edit(e.currentTarget.value); }} />
      {refining && <Button size="sm" disabled={!said || !ready || step.at === "asking"} onClick={press}>Change it</Button>}
      <IconButton icon="x" label="Close" onClick={pane.onClose} />
    </div>
  );

  const body = (
    <div class="say-body">
      {step.at === "typing" && !refining && <>
        <div class="say-list" id="say-list" role="listbox" aria-label="Commands that fit" hidden={!count}>
          {matches.map((m, i) => {
            const n = matchNote(m, pane.os);
            return (
              <button type="button" tabIndex={-1} key={m.command} id={`say-${i}`} class="say-opt" role="option" aria-selected={i === at} title={cover(m.command)} onMouseMove={() => { if (i !== at) setPicked(i); }} onMouseDown={(e) => e.preventDefault()} onClick={() => use(m)}>
                <code>{cover(m.command)}</code>
                <span data-risky={n.risky ? "" : undefined}>{n.risky && <Icon name="warn" size={12} />}{n.text}</span>
              </button>
            );
          })}
          {asks && (
            <button type="button" tabIndex={-1} key="ask" id={`say-${matches.length}`} class="say-opt" role="option" aria-selected={at === matches.length} aria-disabled={!ready} onMouseMove={() => { if (at !== matches.length) setPicked(matches.length); }} onMouseDown={(e) => e.preventDefault()} onClick={press}>
              <b>{ready ? `Ask ${ready.model.name} for a command` : "Looking for your model…"}</b>
              {ready && <span>{`Sends your words, ${sentWith(pane.place())}`}</span>}
            </button>
          )}
        </div>
        {!said && <p class="say-hint">Say it in your own words, such as “find files bigger than 100 MB here”. Your own commands and snippets that fit show as you type. Nothing runs until you press Enter in the terminal.</p>}
        {!!said && !count && model.now.kind !== "ready" && <p class="say-hint">None of your commands or snippets fit.</p>}
        <NoModel model={model} does="turn your words into a command" />
      </>}
      {step.at === "consent" && ready && (
        <Consent model={model} ready={ready} onNo={back} onYes={() => { model.agree("say", ready.others.length ? ready.model : undefined); input.current?.focus({ preventScroll: true }); void send(step.words); }}>
          <p>{`${ready.model.name} gets your words and, with them, ${sentWith(pane.place())}. It does not get what is on the screen, your history or your files.`}</p>
          <p>It answers with a command for you to read. Nothing runs until you press Enter in the terminal.</p>
        </Consent>
      )}
      {step.at === "asking" && <div class="say-wait"><Spinner /><span>{`Asking ${ready?.model.name ?? "your model"}…`}</span><Button size="sm" onClick={back}>Cancel</Button></div>}
      {step.at === "failed" && (
        <div class="say-failed">
          <p role="alert">{step.refused && <b>The answer was not used. </b>}{step.why}</p>
          <div class="say-row">
            <Button size="sm" disabled={!said} onClick={press}>Try again</Button>
            {answer.current && <Button size="sm" kind="ghost" onClick={back}>Back to the last answer</Button>}
          </div>
        </div>
      )}
      {step.at === "ready" && (
        <div class="say-got">
          <p class="say-words">{`“${sofar?.words.join("”, then “") ?? ""}”`}</p>
          <Command pane={pane} line={step.got.command} main onNote={setNote} extra={<Button size="sm" kind="ghost" onClick={fresh}>Start again</Button>}>
            {step.got.does && <p class="say-does">{step.got.does}</p>}
          </Command>
          <PaneNote pane={pane} note={note} />
          {step.got.parts.length > 0 && <dl class="say-parts">{step.got.parts.map((x) => <div key={x.text}><dt><code>{x.text}</code></dt><dd>{x.means}</dd></div>)}</dl>}
          <p class="say-from">{`Written by ${ready?.model.name ?? "your model"}. It can be wrong, so read it before you press Enter.`}</p>
        </div>
      )}
      {count > 0 && <PaneNote pane={pane} note={note} />}
    </div>
  );
  const foot = step.at === "typing" && at >= 0 && (
    <div class="say-foot"><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> {at < matches.length ? "put at the prompt, not run" : "ask"} <Kbd>esc</Kbd> close</div>
  );
  return (
    <Frame pane={pane} label="Say what you want done" near onKeyDown={key}>
      {/* Above the prompt the field is drawn as the lowest line (sayit.css), so it stays where it is while what is over it grows. */}
      <div class="say-in" ref={box}>{field}{body}{foot}<div class="sr-only" role="status">{spoken}</div></div>
    </Frame>
  );
}
