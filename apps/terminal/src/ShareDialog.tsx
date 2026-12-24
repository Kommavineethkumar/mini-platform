// "Share with …": the text that goes to the workspace, in fields the person can change, and the button that sends it. What stands
// in the fields when it is pressed is what goes; nothing has left this device before that.
import { Banner, Button, Dialog, ErrorNote, Field, TextArea, useKeepFocus } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { NAME_MAX, NOTE_MAX, OUTPUT_LINES, coverSnippet, coverText, linesLeftOut, plainName, problemWith, runLine, secretsIn, secretsInSnippet, shareTitle, stored, type Draft, type SnippetDraft } from "./commandShare";
import { MINE_MOST, type Outgoing, type TeamShare, type TeamSnippet } from "./shareRoom";
import "./teamShare.css";

const WHY: Record<string, string> = {
  private: "Your shell kept this command private, or it looks like it holds a secret, so it is not filled in. Write it yourself if it may be shared.",
  long: "This command was too long to keep in full. Write or paste it yourself if it matters.",
  unnamed: "The shell did not say what it ran. Write it yourself if it matters.",
};

/** Sends once, however often it is pressed. When it does not go, the dialog stays with its words and says why. */
export function useSend() {
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (f: () => Promise<void>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true); setError(null);
    try { await f(); } catch (e) { setError((e as Error).message); setBusy(false); } finally { sending.current = false; }
  };
  return { busy, error, send };
}

/**
 * Closing a dialog whose words were changed since `start` (null: they were not shared before either) asks first: Cancel, Escape and a
 * press beside it all come to `close`. `ask` stands in the place of the buttons at the foot while it does.
 */
export function useLeave(words: string, start: string | null, busy: boolean, box: RefObject<HTMLElement>, onClose: () => void) {
  /** The words it asked about. Others were written since: no question any more. */
  const [about, setAbout] = useState<string | null>(null), leaving = about === words;
  // The buttons at the foot take turns, so the keyboard follows them.
  const asked = useRef(false);
  useLayoutEffect(() => {
    if (!leaving && !asked.current) return;
    asked.current = leaving;
    const dialog = box.current?.closest<HTMLElement>('[role="dialog"]');
    if (leaving) dialog?.querySelector<HTMLElement>(".df .btn")?.focus();
    else if (!document.activeElement?.matches(".inp")) dialog?.querySelector<HTMLElement>(".inp")?.focus();
  }, [leaving]);
  // Through a ref: the dialog hears Escape with the handler it was opened with, which would know only the first words.
  const closing = useRef(() => {});
  closing.current = () => { if (busy) return; if (words === start) onClose(); else setAbout(words); };
  return {
    close: () => closing.current(),
    ask: leaving && <><span class="sharehint" role="alert">What you wrote is not shared yet.</span>{/* In the place of Cancel, so pressed twice it is not a press on Share. */}<Button onClick={() => setAbout(null)}>Keep writing</Button><Button kind="danger" onClick={onClose}>Throw it away</Button></>,
  };
}

/** Lines a command takes in a field this wide (about 40 letters on a narrow window), so that none of it stands half cut; past `most` it scrolls. */
export const rowsOf = (text: string, most = 4) => Math.min(most, text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 40)), 0));

/** Asks about what looks like a secret in `text`, until it is covered or the person has looked at that very text and called it fine. */
export function useSecretAsk(found: number, text: string, cover: (() => void) | null) {
  const [fine, setFine] = useState<string | null>(null);
  const asks = found > 0 && fine !== text;
  return {
    asks,
    banner: asks && (
      <Banner tone="warn" action={<>
        {cover && <Button size="sm" onClick={cover}>{found === 1 ? "Cover it" : "Cover them"}</Button>}
        <Button size="sm" kind="ghost" onClick={() => setFine(text)}>{found === 1 ? "It may be shared" : "They may be shared"}</Button>
      </>}>{found === 1 ? "Something here looks like a secret." : `${found} things here look like secrets.`}</Banner>
    ),
  };
}

export function ShareDialog(p: {
  draft: Draft;
  /** The workspace or project. */
  team: string;
  offline: boolean;
  /** My own that sharing this many more bytes takes off the list. */
  makesWay(bytes: number): readonly TeamShare[];
  /** Rejects with words for the screen. */
  onShare(what: Outgoing): Promise<void>;
  onClose(): void;
}) {
  const { draft } = p;
  const [note, setNote] = useState(draft.note ?? "");
  const [command, setCommand] = useState(draft.command ?? "");
  const [output, setOutput] = useState(draft.output);
  const { busy, error, send } = useSend();
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box); // the warning goes with the button that answers it
  const inOutput = useMemo(() => secretsIn("", output), [output]);
  const inWords = useMemo(() => secretsIn(command, note), [command, note]);
  const cover = () => { setNote(coverText(note).text); setCommand(coverText(command).text); setOutput(coverText(output).text); };
  const words = `${note}\n${command}\n${output}`;
  const { asks, banner } = useSecretAsk(inWords + inOutput, words, inOutput + coverText(command).n + coverText(note).n > 0 ? cover : null);
  const [start] = useState(draft.note === undefined ? words : null);
  const { close, ask } = useLeave(words, start, busy, box, p.onClose);
  const wrong = problemWith(command, output);
  const gone = p.makesWay(stored([note, command, output]));
  const ran = runLine(draft.run);

  const share = () => { if (!asks && !wrong) void send(() => p.onShare({ command, output, left: draft.left, run: draft.run, note })); };

  return (
    <Dialog width={640} onClose={close} title={draft.command === null ? "Share this text" : "Share this command"}
      sub={`Everyone in ${p.team} can read it. They get a copy of what is below, and nothing more: nobody can type in your terminal.`}
      footer={ask || <><Button onClick={close}>Cancel</Button><Button kind="primary" icon="share" busy={busy} disabled={busy || asks || !!wrong} onClick={share}>Share with {p.team}</Button></>}>
      <TextArea label="What should they look at? (optional)" value={note} rows={1} maxLength={NOTE_MAX} onInput={setNote} />
      {draft.command !== null && <TextArea label="Command" mono value={command} onInput={setCommand} rows={rowsOf(command)} hint={draft.untold ? WHY[draft.untold] : undefined} />}
      <div class="sharebody" ref={box}>
        <TextArea label={draft.command === null ? "Text" : "What it printed"} mono resizable value={output} onInput={setOutput} rows={draft.gone === "all" ? 2 : 10}
          hint={draft.gone === "all" ? "What it printed has scrolled out of the terminal."
            : draft.left > 0 ? `${linesLeftOut(draft.left)}. The end is here, up to ${OUTPUT_LINES.toLocaleString("en-US")} lines.`
            : draft.gone === "start" ? "The beginning has scrolled out of the terminal." : undefined} />
        <div class="sharefacts">
          <p role="status">{draft.covered > 0
            ? <><b>{draft.covered === 1 ? "1 value that looks like a secret was covered." : `${draft.covered} values that look like secrets were covered.`}</b> Check the rest yourself: this can miss some.</>
            : "Read it through first. Anything private that you leave in goes too."}</p>
          <p>Your name and the time go with it{ran ? <>, and how it ended: {ran}</> : ""}.</p>
          {gone[0] && <p>{gone.length === 1 ? <>This one takes the place of your oldest, <code>{shareTitle(gone[0])}</code>.</> : `This one takes the place of your ${gone.length} oldest.`} You can keep {MINE_MOST} shared, fewer when they are long.</p>}
          {p.offline && <p>You are offline. It goes out when you are back online.</p>}
        </div>
        {banner}
      </div>
      <ErrorNote error={error ?? (output || command ? wrong : null)} />
    </Dialog>
  );
}

/** The same for a saved snippet, new to the team or one of mine to change. */
export function ShareSnippetDialog(p: {
  draft: SnippetDraft;
  team: string;
  offline: boolean;
  /** What I share already: a second one with the same name takes the first one's place. */
  mine: readonly TeamSnippet[];
  onShare(what: Pick<TeamSnippet, "name" | "text">, key?: string): Promise<void>;
  onClose(): void;
}) {
  const { draft } = p;
  const [name, setName] = useState(draft.name);
  const [text, setText] = useState(draft.text);
  const { busy, error, send } = useSend();
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box);
  const words = `${name}\n${text}`, [start] = useState(words);
  const { close, ask } = useLeave(words, start, busy, box, p.onClose);
  const cover = () => { setName(coverText(name).text); setText(coverSnippet(text).text); };
  const { asks, banner } = useSecretAsk(secretsInSnippet(name, text), words, coverText(name).n + coverSnippet(text).n > 0 ? cover : null);
  const long = name.trim().length > NAME_MAX, wrong = text.trim() ? problemWith(text, "") : null;
  const same = draft.key ? undefined : p.mine.find((s) => s.name === plainName(name));
  const share = () => { void send(() => p.onShare({ name, text }, draft.key ?? same?.key)); };
  return (
    <Dialog width={560} onClose={close} title={draft.key ? "Change this snippet" : "Share this snippet"}
      sub={`Everyone in ${p.team} finds it in their snippets and can put it at their own prompt. It does not run until they press Enter.`}
      footer={ask || <><Button onClick={close}>Cancel</Button>
        <Button kind="primary" icon={draft.key ? undefined : "share"} busy={busy} disabled={busy || asks || long || !!wrong || !plainName(name) || !text.trim()} onClick={share}>{draft.key ? "Save for" : "Share with"} {p.team}</Button></>}>
      <Field label="Name" value={name} onInput={setName} error={long ? `Keep the name under ${NAME_MAX} characters.` : undefined} />
      <div class="sharebody" ref={box}>
        <TextArea label="Command" mono value={text} onInput={setText} rows={Math.min(8, Math.max(2, text.split("\n").length))} hint="{{name}} is a part that each person fills in." />
        <div class="sharefacts">
          <p role="status">{draft.covered > 0
            ? <><b>{draft.covered === 1 ? "1 value that looks like a secret is now a part to fill in." : `${draft.covered} values that look like secrets are now parts to fill in.`}</b> Check the rest yourself: this can miss some.</>
            : "Read it through first. Anything private that you leave in goes too."}</p>
          <p>Your name and the time go with it.</p>
          {same && <p>It takes the place of the one you shared with this name.</p>}
          {p.offline && <p>You are offline. It goes out when you are back online.</p>}
        </div>
        {banner}
      </div>
      <ErrorNote error={error ?? wrong} />
    </Dialog>
  );
}
