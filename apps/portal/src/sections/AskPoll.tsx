// Asking a poll: a question, two to ten options, and how people vote. It is posted to the conversation as a message.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, Checkbox, DateTimeField, Dialog, Field, Icon, IconButton, Select } from "@mini/kit";
import { toPortalError } from "../host";
import { notReached } from "../reach";
import { CLOSINGS, EMPTY_POLL, MAX_OPTION, MAX_OPTIONS, MIN_OPTIONS, checkPoll, fieldTime, pastedOptions, type PollDraft, type PollInput, type PollTrouble } from "../polls";
import "./polls.css";

const newId = (): string => `poll-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/** `onAsk` throws what went wrong; what was written stays then. */
export function AskPoll({ canBePrivate, place, onAsk, onClose }: { /** Enough people that a total does not say who chose what. */ canBePrivate: boolean; /** Where it goes: "# eng", "Bea Lund". */ place: string; onAsk: (input: PollInput, clientId: string) => Promise<void>; onClose: () => void }) {
  const [d, setD] = useState<PollDraft>(EMPTY_POLL), [wrong, setWrong] = useState<PollTrouble>({}), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const running = useRef(false), rows = useRef<HTMLUListElement>(null), id = useId();
  // The same poll sent again after a lost answer is one poll; other words are another.
  const sent = useRef({ words: "", id: "" });
  // The option the keyboard goes to once it is drawn.
  const next = useRef<number | null>(null);
  const boxes = () => [...(rows.current?.querySelectorAll<HTMLInputElement>("input") ?? [])];
  useEffect(() => { if (next.current !== null) { boxes()[next.current]?.focus(); next.current = null; } });
  const edit = (change: Partial<PollDraft>) => { setD((was) => ({ ...was, ...change })); setError(""); };
  const option = (i: number, text: string) => { edit({ options: d.options.map((o, n) => (n === i ? text : o)) }); setWrong(({ options: _, ...rest }) => rest); };
  const add = () => { if (d.options.length >= MAX_OPTIONS) return; next.current = d.options.length; edit({ options: [...d.options, ""] }); };
  const remove = (i: number, to = Math.min(i, d.options.length - 2)) => { next.current = to; edit({ options: d.options.filter((_, n) => n !== i) }); setWrong(({ options: _, ...rest }) => rest); };
  const post = async () => {
    if (running.current) return;
    const checked = checkPoll(d, Date.now());
    if ("wrong" in checked) {
      setWrong(checked.wrong);
      const at = Object.keys(checked.wrong.options ?? {})[0];
      if (!checked.wrong.question && at !== undefined) boxes()[Number(at)]?.focus();
      return;
    }
    const { closesAt: _, ...what } = checked.ask, words = JSON.stringify(what);
    if (sent.current.words !== words) sent.current = { words, id: newId() };
    running.current = true; setBusy(true); setError(""); setWrong({});
    try { await onAsk(checked.ask, sent.current.id); onClose(); }
    catch (e) { setError(notReached(e) ? "Portal could not be reached, so the poll is not posted yet. Try again when you are connected." : toPortalError(e).message); }
    finally { running.current = false; setBusy(false); }
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.repeat) return;
      if (e.metaKey || e.ctrlKey) { void post(); return; }
      if (i < d.options.length - 1) boxes()[i + 1]?.focus();
      else if (d.options[i]?.trim()) add();
    } else if (e.key === "Backspace" && !e.repeat && !d.options[i] && d.options.length > MIN_OPTIONS) { e.preventDefault(); remove(i, Math.max(0, i - 1)); }
  };
  const paste = (e: ClipboardEvent, i: number) => {
    const all = d.options[i] ? null : pastedOptions(d.options, i, e.clipboardData?.getData("text/plain") ?? "");
    if (!all) return;
    e.preventDefault();
    next.current = all.length - 1;
    edit({ options: all });
  };
  const left = MAX_OPTIONS - d.options.length;
  return (
    <Dialog title="Ask a poll" sub={`Everyone in ${place} can vote, and change their vote until it closes.`} width={480} typed={[d.question, ...d.options]} onClose={() => { if (!running.current) onClose(); }}
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button kind="primary" disabled={busy} onClick={() => void post()}>{busy ? "Posting…" : "Post poll"}</Button></>}>
      <div class="poll-ask">
        <Field label="Question" value={d.question} placeholder="Where shall we eat on Friday?" autoFocus disabled={busy} error={wrong.question}
          onInput={(question) => { edit({ question }); setWrong(({ question: _, ...rest }) => rest); }} onEnter={() => boxes()[0]?.focus()} />
        <fieldset class="poll-edit" disabled={busy}>
          <legend class="lbl">Options</legend>
          <ul ref={rows}>
            {d.options.map((o, i) => {
              const bad = wrong.options?.[i];
              return <li key={i}>
                <span class="poll-edit-no num" aria-hidden="true">{i + 1}</span>
                <span class="poll-edit-box">
                  <input class="inp" aria-label={`Option ${i + 1}`} value={o} maxLength={MAX_OPTION} placeholder={i === 0 ? "Pizza" : i === 1 ? "Thai" : ""} aria-invalid={bad ? true : undefined} aria-describedby={bad ? `${id}-${i}` : undefined}
                    onInput={(e) => option(i, e.currentTarget.value)} onKeyDown={(e) => onKey(e, i)} onPaste={(e) => paste(e, i)} />
                  {bad && <span id={`${id}-${i}`} class="poll-wrong" role="alert">{bad}</span>}
                </span>
                {d.options.length > MIN_OPTIONS && <IconButton icon="x" size={14} label={`Remove option ${i + 1}`} onClick={() => remove(i)} />}
              </li>;
            })}
          </ul>
          {left > 0
            ? <Button size="sm" kind="ghost" icon="plus" onClick={add}>Add option</Button>
            : <p class="hint">A poll has at most {MAX_OPTIONS} options.</p>}
        </fieldset>
        <div class="poll-set">
          <Checkbox checked={d.multiple} disabled={busy} onChange={(multiple) => edit({ multiple })} label="People can choose more than one" />
          {canBePrivate && <Checkbox checked={d.private} disabled={busy} onChange={(on) => edit({ private: on })} label="Private votes" sub="Everyone sees the totals. Nobody sees who chose what, not even you." />}
        </div>
        <div class="poll-when">
          <Select label="Closes" value={d.closing} options={CLOSINGS} disabled={busy} onChange={(closing) => { edit({ closing, ...(closing === "pick" && !d.picked ? { picked: fieldTime(Date.now() + 86_400_000) } : {}) }); setWrong(({ closing: _, ...rest }) => rest); }} />
          {d.closing === "pick" && <DateTimeField label="Day and time" value={d.picked} min={fieldTime(Date.now())} disabled={busy} error={wrong.closing} onInput={(picked) => { edit({ picked }); setWrong(({ closing: _, ...rest }) => rest); }} />}
        </div>
        {error && <p class="poll-wrong" role="alert"><Icon name="warn" size={14} /> {error}</p>}
      </div>
    </Dialog>
  );
}
