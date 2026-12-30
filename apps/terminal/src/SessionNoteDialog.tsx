// Labs: Save a session as a note. The text that goes to Notes, before it goes: which commands, with or without what they printed,
// under what title. The text shown is the text sent, to the letter. It cannot be typed in here, so a value that was taken out of it
// has no way back in; Notes is where it is edited.
import { Button, Checkbox, Dialog, EmptyPanel, ErrorNote, Field } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { TITLE_MAX, cleanTitle, coveredWords, noteOf, noteOfScreen, privateWords, secretTitle, whyNot, type NoteCommand } from "./sessionNote";
import "./teamShare.css";
import "./sessionNote.css";

/** The session as it was when the dialog opened. */
export interface NoteSource {
  commands: readonly NoteCommand[];
  /** Commands that are never offered. */
  hidden: number;
  /** The terminal's last lines, when no command is known. */
  screen: readonly string[];
  /** How wide the terminal is. */
  cols: number;
  shellIntegration: boolean;
  /** Only these are ticked at first. */
  only?: readonly number[];
}

const firstTitle = (): string => `Terminal session, ${new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}`;

export function SessionNoteDialog(p: { source: NoteSource; onSend(title: string, text: string): Promise<void>; onClose(): void }) {
  const { commands, hidden, screen, cols } = p.source;
  const [title, setTitle] = useState(firstTitle);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(() => new Set(commands.map((c) => c.id).filter((id) => p.source.only?.includes(id) ?? true)));
  const [output, setOutput] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Two presses in one moment hand it over once. */
  const sending = useRef(false);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  // Under a long text it would be out of sight, and the press on Open in Notes would seem to do nothing.
  const said = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) said.current?.scrollIntoView?.({ block: "nearest" }); }, [error]);

  const note = useMemo(() => (commands.length ? noteOf(commands.filter((c) => ticked.has(c.id)), output) : noteOfScreen(screen, cols)), [commands, screen, cols, ticked, output]);
  const change = (fn: () => void) => { setError(null); fn(); };
  const name = cleanTitle(title), badTitle = secretTitle(title);

  if (!commands.length && !note.text) {
    return (
      <Dialog width={440} title="Save this session as a note" onClose={p.onClose} footer={<Button onClick={p.onClose}>Close</Button>}>
        <EmptyPanel size="compact" icon="note" title="Nothing to save yet" body={hidden > 0 ? privateWords(hidden) : "Run a command first, then open this again."} />
      </Dialog>
    );
  }

  const last = commands[commands.length - 1];
  const onlyLast = !!last && ticked.size === 1 && ticked.has(last.id);
  const ready = !!note.text && !note.tooLong && !!name && !badTitle && !busy;
  const send = async () => {
    if (!ready || sending.current) return;
    sending.current = true;
    setBusy(true); setError(null);
    try { await p.onSend(name, note.text); }
    catch (e) { if (here.current) setError(whyNot(e)); }
    finally { sending.current = false; if (here.current) setBusy(false); }
  };

  return (
    <Dialog width={640} title="Save this session as a note" sub="Notes gets the title and the text below, and nothing more. It saves nothing until you press Save there." onClose={p.onClose}
      footer={<><Button onClick={p.onClose}>Cancel</Button><Button kind="primary" icon="note" busy={busy} disabled={!ready} onClick={() => void send()}>Open in Notes</Button></>}>
      {/* No Enter to send: the text below is there to be read first. */}
      <Field label="Title" value={title} onInput={(v) => change(() => setTitle(v.slice(0, TITLE_MAX)))}
        error={badTitle ? "The title looks like it holds a secret. Change it first." : name ? undefined : "Give the note a title."} />
      {commands.length > 0 && (
        <section aria-label="Commands to keep">
          <div class="snote-head">
            <h3>Commands to keep <span>{ticked.size} of {commands.length}</span></h3>
            {commands.length > 1 && <>
              <Button size="sm" kind="ghost" disabled={ticked.size === commands.length} onClick={() => change(() => setTicked(new Set(commands.map((c) => c.id))))}>Keep all</Button>
              <Button size="sm" kind="ghost" disabled={onlyLast} onClick={() => change(() => setTicked(new Set(last ? [last.id] : [])))}>Only the last one</Button>
            </>}
          </div>
          <ul class="snote-list">
            {commands.map((c) => (
              <li key={c.id}>
                <Checkbox checked={ticked.has(c.id)} label={c.command ? <code>{c.label}</code> : c.label} sub={c.ending ?? undefined}
                  onChange={(on) => change(() => setTicked((t) => { const next = new Set(t); if (on) next.add(c.id); else next.delete(c.id); return next; }))} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {commands.length > 0 && <Checkbox checked={output} onChange={(on) => change(() => setOutput(on))} label="Include what they printed" />}
      <section aria-label="What goes to Notes">
        <div class="snote-head"><h3>What goes to Notes</h3></div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, and the keyboard has to reach its end */}
        {note.text ? <pre class="sharepre snote-text" tabIndex={0}>{note.text}</pre> : <p class="shareleft">Choose a command to keep.</p>}
      </section>
      <div class="sharefacts">
        <p role="status">{!note.text ? null : note.covered > 0
          ? <><b>{coveredWords(note.covered)}</b> Each one shows as <code>&lt;covered&gt;</code>. This can miss some, so look the text over before it goes.</>
          : "Nothing in it was recognised as a secret. This can miss some, so look the text over before it goes."}</p>
        {hidden > 0 && <p>{privateWords(hidden)}</p>}
        {commands.length === 0 && <p>{p.source.shellIntegration
          ? "Terminal has not seen a command in this session, so this is the end of what is in the terminal."
          : "Terminal can't see your commands, so this is the end of what is in the terminal. To choose commands, turn on Shell integration in Terminal's settings, then open a new session."}</p>}
        <p>Notes adds a line that says it came from Terminal.</p>
      </div>
      <div ref={said}><ErrorNote error={error ?? (note.tooLong ? "This is too long for one note. Keep fewer commands." : null)} /></div>
    </Dialog>
  );
}
