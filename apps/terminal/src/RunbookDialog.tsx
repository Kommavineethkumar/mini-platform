// "New runbook": the name and the steps in fields, and the button that shares them. What stands in the fields when it is pressed is
// what goes; nothing has left this device before that.
import { Button, Dialog, ErrorNote, Field, IconButton, TextArea, useKeepFocus } from "@mini/kit";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { NAME_MAX, NOTE_MAX, plainName } from "./commandShare";
import { STEPS_MAX, bookProblem, command, commandProblem, coverBook, newStep, oneLine, secretsInBook, tidyBook, type BookDraft, type Step } from "./runbook";
import { useSecretAsk, useSend } from "./ShareDialog";
import "./teamShare.css";

/** Where the field does not grow by itself (teamShare.css), room for most of a long command. */
const rowsFor = (command: string) => Math.min(4, Math.max(1, Math.ceil(command.length / 60)));
const words = (d: BookDraft) => JSON.stringify([d.title, d.steps.map((s) => [s.text, s.command])]);

export function RunbookDialog(p: {
  draft: BookDraft;
  /** Its words were written before and are not shared, so they do not go without a question either. */
  kept: boolean;
  /** The workspace or project. */
  team: string;
  offline: boolean;
  /** Every change, so the words outlive a move to another workspace. */
  onWrite(d: BookDraft): void;
  /** Rejects with words for the screen. */
  onShare(what: BookDraft): Promise<void>;
  onClose(): void;
}) {
  const [draft, setDraft] = useState(p.draft);
  const [start] = useState(() => (p.kept ? null : words(p.draft)));
  /** Presses of Share that found something missing. */
  const [tried, setTried] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const { busy, error, send } = useSend();
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box);
  /** Where the keyboard goes once a step was added or moved. */
  const goTo = useRef<string | null>(null);
  useLayoutEffect(() => {
    const li = goTo.current ? [...box.current?.querySelectorAll<HTMLElement>("[data-step]") ?? []].find((e) => e.dataset.step === goTo.current) : undefined;
    goTo.current = null;
    li?.querySelector<HTMLElement>(".inp")?.focus();
  }, [draft.steps]);

  // The buttons at the foot take turns, so the keyboard follows them.
  const asked = useRef(false);
  useLayoutEffect(() => {
    if (!leaving && !asked.current) return;
    asked.current = leaving;
    if (leaving) box.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>(".df .btn.primary")?.focus();
    else if (!box.current?.contains(document.activeElement)) box.current?.querySelector<HTMLElement>(".inp")?.focus();
  }, [leaving]);

  const change = (next: BookDraft) => { setDraft(next); setLeaving(false); p.onWrite(next); };
  const edit = (id: string, patch: Partial<Step>) => change({ ...draft, steps: draft.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  const add = () => { const s = newStep(); goTo.current = s.id; change({ ...draft, steps: [...draft.steps, s] }); };
  const up = (i: number) => {
    const steps = [...draft.steps], [s] = steps.splice(i, 1);
    if (!s) return;
    steps.splice(i - 1, 0, s);
    goTo.current = s.id;
    change({ ...draft, steps });
  };

  const { asks, banner } = useSecretAsk(useMemo(() => secretsInBook(draft), [draft]), words(draft), words(coverBook(draft)) !== words(draft) ? () => change(coverBook(draft)) : null);
  const wrong = bookProblem(draft);
  // What is missing is said at its field, and the keyboard goes there: with many steps the end of the dialog is out of sight.
  const noName = !plainName(draft.title), long = draft.title.trim().length > NAME_MAX;
  const bare = draft.steps.find((s) => command(s.command) && !oneLine(s.text, NOTE_MAX));
  const atField = noName || long || !!bare || draft.steps.some((s) => commandProblem(s.command));
  useLayoutEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);
  const share = () => { if (wrong) setTried(tried + 1); else if (!asks) void send(() => p.onShare({ ...draft, ...tidyBook(draft) })); };
  // Escape and a press beside the dialog come here too: words that took a while to write do not go without a question.
  // Through a ref: the dialog hears Escape with the handler it was opened with, which would know only the first words.
  const closing = useRef(() => {});
  closing.current = () => { if (busy) return; if (words(draft) === start) p.onClose(); else setLeaving(true); };
  const close = () => closing.current();

  return (
    <Dialog width={640} onClose={close} title={draft.key ? "Change this runbook" : "New runbook"}
      sub={`Everyone in ${p.team} can read it, put its commands in their own prompt and tick off the steps. No command runs until they press Enter.`}
      footer={leaving
        ? <><span class="sharehint" role="alert">What you wrote is not shared yet.</span><Button kind="danger" onClick={p.onClose}>Throw it away</Button><Button kind="primary" onClick={() => setLeaving(false)}>Keep writing</Button></>
        : <><Button onClick={close}>Cancel</Button><Button kind="primary" icon={draft.key ? undefined : "users"} busy={busy} disabled={busy || asks} onClick={share}>{draft.key ? "Save for" : "Share with"} {p.team}</Button></>}>
      <div class="sharebody" ref={box}>
        <Field label="Name" value={draft.title} placeholder="Restart the staging queue" onInput={(title) => change({ ...draft, title })} error={long ? `Keep the name under ${NAME_MAX} characters.` : tried && noName ? "Give it a name first." : undefined} />
        <ol class="bookedit">
          {draft.steps.map((s, i) => (
            <li key={s.id} data-step={s.id}>
              <fieldset aria-label={`Step ${i + 1}`}>
                <div class="sharehead">
                  <h3>Step {i + 1}</h3>
                  <span>
                    {i > 0 && <IconButton icon="up" label={`Move step ${i + 1} up`} onClick={() => up(i)} />}
                    {draft.steps.length > 1 && <IconButton icon="trash" label={`Remove step ${i + 1}`} onClick={() => change({ ...draft, steps: draft.steps.filter((x) => x !== s) })} />}
                  </span>
                </div>
                <TextArea ariaLabel="What to do" placeholder="What to do" rows={1} maxLength={NOTE_MAX} value={s.text} error={tried && !noName && s === bare ? "Say in a few words what this step does." : undefined} onInput={(text) => edit(s.id, { text })} />
                <TextArea ariaLabel="Command (optional)" placeholder="Command (optional)" mono rows={rowsFor(s.command)} value={s.command} error={commandProblem(s.command) ?? undefined} onInput={(command) => edit(s.id, { command })} />
              </fieldset>
            </li>
          ))}
        </ol>
        {draft.steps.length < STEPS_MAX && <div><Button size="sm" icon="plus" onClick={add}>Add a step</Button></div>}
        <div class="sharefacts">
          <p>Read it through first. Anything private that you leave in goes too. Your name and the time go with it.</p>
          {draft.key && <p>A step you change loses its ticks and notes.</p>}
          {p.offline && <p>You are offline. It goes out when you are back online.</p>}
        </div>
        {banner}
      </div>
      <ErrorNote error={error ?? (tried && !atField ? wrong : null)} />
    </Dialog>
  );
}
