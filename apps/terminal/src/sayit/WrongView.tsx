// Labs: What went wrong. A failed command in plain words: first what Terminal can tell by itself (wrong.ts), then, on a press, the
// model the person chose. What the command printed is only read and quoted here; a command from either is put at the prompt by a press.
import { Button, IconButton, Spinner, useFocusScope } from "@mini/kit";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { maskedText } from "../secretCover";
import { HIDDEN_WORD, REPLY_TOKENS, askFailed, explainRequest, hidden, outputToSend, readExplained, sentWith, type Explained } from "./ask";
import { Command, Consent, Frame, NoModel, PaneNote, useAsk, useModel, type Pane } from "./parts";
import { whatWentWrong } from "./wrong";

/** The failed command as it was when the panel opened. */
export interface Failed {
  command: string | null;
  exit: number;
  /** Null when nothing of it is left in the terminal. */
  output: readonly string[] | null;
  cols: number;
  seen: readonly string[];
}

type Step = { at: "local" } | { at: "consent" } | { at: "asking" } | { at: "ready"; got: Explained; from: string } | { at: "failed"; why: string };

function Tries({ pane, tries, onNote }: { pane: Pane; tries: readonly { text: string; command?: string }[]; onNote(n: string): void }) {
  if (!tries.length) return null;
  return (
    <ul class="say-tries">
      {tries.map((t, i) => (
        <li key={i}>
          {t.text && <p>{t.text}</p>}
          {t.command && <Command pane={pane} line={t.command} onNote={onNote} />}
          {t.command?.includes(HIDDEN_WORD) && <p class="say-from">{`Put your own value in the place of ${HIDDEN_WORD} first.`}</p>}
        </li>
      ))}
    </ul>
  );
}

export function WrongView({ pane, failed }: { pane: Pane; failed: Failed }) {
  const model = useModel(), { ask, cancel } = useAsk();
  const [step, setStep] = useState<Step>({ at: "local" });
  const [note, setNote] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null), head = useRef<HTMLHeadingElement>(null);
  useFocusScope(box, { trap: true, restore: false, autofocus: false });
  // The heading takes the keyboard: it is read out, and Enter on it does nothing.
  const shown = !!pane.rect && pane.front, wasShown = useRef(false);
  useLayoutEffect(() => { if (shown && !wasShown.current) head.current?.focus({ preventScroll: true }); wasShown.current = shown; }, [shown]);

  const local = useMemo(() => whatWentWrong({ command: failed.command, exit: failed.exit, output: failed.output ?? [], os: pane.os, shell: pane.shell, history: pane.history(), seen: failed.seen }), [failed]);
  const sent = useMemo(() => outputToSend(failed.output ?? [], failed.cols), [failed]);
  const command = failed.command === null ? null : hidden(failed.command);
  const ready = model.now.kind === "ready" ? model.now : null;

  const send = async () => {
    if (!ready) return;
    const { model: m } = ready;
    setNote(null);
    setStep({ at: "asking" });
    head.current?.focus({ preventScroll: true });
    try {
      const answer = await ask(m, explainRequest({ command, exit: failed.exit, output: sent.lines }, pane.place()), REPLY_TOKENS);
      if (answer === null) return;
      const got = readExplained(answer);
      setStep(got.ok ? { at: "ready", got: got.value, from: m.name } : { at: "failed", why: got.why });
    } catch (e) { setStep({ at: "failed", why: askFailed(e, m.name) }); }
  };
  const press = () => { if (!ready || step.at === "asking") return; if (model.agreed.explain) void send(); else setStep({ at: "consent" }); };
  const back = () => { cancel(); setStep({ at: "local" }); head.current?.focus({ preventScroll: true }); };
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault(); e.stopPropagation();
    if (e.repeat) return;
    if (step.at === "asking" || step.at === "consent") back(); else pane.onClose();
  };

  const name = failed.command === null ? null : pane.session.covering ? maskedText(failed.command) : failed.command;
  const lines = `${sent.lines.length === 1 ? "the last line" : `the last ${sent.lines.length} lines`} it printed`;
  const what = (
    <pre class="say-sent" role="region" tabIndex={0} aria-label="What is sent">{[command === null ? "(The command is left out: it was marked private or not told.)" : `$ ${command}`, ...sent.lines, `Exit code ${failed.exit}`].join("\n")}</pre>
  );
  return (
    <Frame pane={pane} label="What went wrong" near={false} onKeyDown={key}>
      <div class="say-in" ref={box}>
          <div class="say-head">
            <h2 ref={head} tabIndex={-1}>What went wrong</h2>
            {name && <code title={name}>{name}</code>}
            <IconButton icon="x" label="Close" onClick={pane.onClose} />
          </div>
          <div class="sr-only" role="status">{step.at === "asking" ? `Asking ${ready?.model.name ?? "your model"}…` : step.at === "ready" ? [step.got.happened, step.got.why].filter(Boolean).join(" ") : ""}</div>
          <div class="say-body">
            {local
              ? <div class="say-got"><p class="say-does"><b>{local.happened}</b> {local.why}</p><Tries pane={pane} tries={local.tries} onNote={setNote} /></div>
              : step.at !== "ready" && <p class="say-hint">{failed.output === null ? `What this command printed has left the terminal, so there is only its exit code to go by: ${failed.exit}.` : `This is not one of the common failures Terminal knows by itself. The command ended with exit code ${failed.exit}.`}</p>}
            <PaneNote pane={pane} note={note} />
            <NoModel model={model} does="explain other failures too" />
            {ready && step.at === "local" && (
              <div class="say-more">
                <Button size="sm" icon="agent" onClick={press}>{`Explain with ${ready.model.name}`}</Button>
                {model.agreed.explain && <details class="say-what"><summary>What is sent</summary>{what}</details>}
              </div>
            )}
            {ready && step.at === "consent" && (
              <Consent model={model} ready={ready} onNo={back} onYes={() => { model.agree("explain", ready.others.length ? ready.model : undefined); void send(); }}>
                <p>{`${ready.model.name} gets the command${sent.lines.length ? ` and ${lines}` : ""}, with ${sentWith(pane.place())}. This is all of it:`}</p>
                {what}
                <p>{`Values that look like keys or passwords are replaced with ${HIDDEN_WORD}. That is a help, not a guarantee, so look it over.`}</p>
              </Consent>
            )}
            {step.at === "asking" && <div class="say-wait"><Spinner /><span>{`Asking ${ready?.model.name ?? "your model"}…`}</span><Button size="sm" onClick={back}>Cancel</Button></div>}
            {step.at === "failed" && <div class="say-failed"><p role="alert">{step.why}</p><Button size="sm" onClick={press}>Try again</Button></div>}
            {step.at === "ready" && (
              <section class="say-got say-answer" aria-label={`From ${step.from}`}>
                <div>
                  {step.got.happened && <><h3>What happened</h3><p>{step.got.happened}</p></>}
                  {step.got.why && <><h3>Why</h3><p>{step.got.why}</p></>}
                </div>
                {step.got.tries.length > 0 && <><h3>What to try</h3><Tries pane={pane} tries={step.got.tries} onNote={setNote} /></>}
                <p class="say-from">{`Written by ${step.from}. It can be wrong, so read a command before you press Enter.`}</p>
              </section>
            )}
          </div>
        </div>
    </Frame>
  );
}
