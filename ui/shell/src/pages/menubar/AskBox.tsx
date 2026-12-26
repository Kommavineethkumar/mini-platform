// The menu bar's one box: ask Mini's agent, describe an app for the Builder, or save a note. The words are sent as a glance act
// (state/glancePresenter.ts); the main shell runs them (state/glanceAsk.ts) and publishes what comes of it.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ref } from "preact";
import { Button, Icon, IconButton, platformKind } from "@mini/kit";
import { askProblem, type GlanceAskTo } from "../../state/glanceChat";
import { COPIED_TEXT, GLANCE_FILES_MAX, GLANCE_PASTE_LONG, glanceFilesFit } from "../../state/glanceFiles";
import { sendGlanceAct } from "../../state/glancePresenter";
import { type FileRefusal, filesAnswer, filesOver } from "../../state/pickedFiles";
import { formatChord, osOf } from "../../state/shortcutsModel";
import { openPictureSettings, pictureAnswer } from "../../state/screenPicture";
import { AddMenu } from "./AddMenu";
import { type Added, ATTACH_WORDS, type Attachment, attachCopied, attachFile, attachPicture, attachScreen, attachText, fileName, filesIn, forPerson, leftOut, whyNot } from "./attach";

export const ASK_MODES: Record<GlanceAskTo, { label: string; icon: string; hint: string; send: string }> = {
  agent: { label: "Chat", icon: "agent", hint: "Message Mini", send: "Send to Mini" },
  builder: { label: "Build", icon: "puzzle", hint: "Describe an app to make", send: "Start the app" },
  notes: { label: "Note", icon: "note", hint: "Write a note", send: "Save the note" },
};

const REFUSED: Record<Exclude<FileRefusal, "too_many">, string> = { too_large: ATTACH_WORDS.heavy, unreadable: ATTACH_WORDS.file, folder: ATTACH_WORDS.folder };

/** The paste key, written for this computer. */
const PASTE_KEY = formatChord("Mod+V", osOf(platformKind()));

export interface AskBoxProps {
  /** Where words can go now. With one place there is nothing to choose, so no choice is drawn. */
  modes: readonly GlanceAskTo[];
  mode: GlanceAskTo;
  onMode?: (m: GlanceAskTo) => void;
  text: string;
  onText: (t: string) => void;
  /** Files, copied text and pictures that go with the next message to Mini. Kept by the window, as the words are. */
  files: readonly Attachment[];
  onFiles: (next: (now: readonly Attachment[]) => readonly Attachment[]) => void;
  /** The window was let go with something added to the message: say so, once. */
  gone?: boolean;
  onGone?: () => void;
  busy?: boolean;
  voice?: boolean;
  /** Answers with why it could not begin, or nothing. */
  onVoice?: () => Promise<string | undefined> | undefined;
  hint?: string;
  /** What Up brings back into an empty box: the last message sent. */
  recall?: string;
  onSent?: (to: GlanceAskTo) => void;
  /** Chat only: the bot the words are for. */
  bot?: string;
  /** While busy, Enter holds the words and they go when the answer is in. `"stopped"` lets go of them instead: they stay in the box. */
  hold?: "going" | "done" | "stopped";
  /** The words were sent from the box at home while Mini was busy: they wait here, held. */
  startHeld?: boolean;
  /** Home only: sent while Mini is busy with its own chat. The words go on in the conversation, held. */
  onBusy?: () => void;
  inputRef: Ref<HTMLTextAreaElement> & { current: HTMLTextAreaElement | null };
}

export function AskBox({ modes, mode, onMode, text, onText, files, onFiles, gone, onGone, busy, voice, onVoice, hint, recall, onSent, bot, hold, startHeld, onBusy, inputRef }: AskBoxProps) {
  const [error, setError] = useState("");
  const [held, setHeld] = useState(false);
  useEffect(() => { if (startHeld) setHeld(true); }, [startHeld]);
  const sending = useRef(false);
  const m = ASK_MODES[mode];
  const problem = askProblem(text, mode);
  const chat = mode === "agent", canAttach = modes.includes("agent");
  const adding = useRef(0);
  const [reading, setReading] = useState(false);
  const reads = async (what: () => Promise<void>) => {
    adding.current += 1;
    setReading(true); setError("");
    try { await what(); } finally {
      adding.current -= 1;
      if (!adding.current) setReading(false);
      inputRef.current?.focus();
    }
  };
  /** Puts it in the box when the message has room. Files only go to Mini, so adding one turns the box to Chat. */
  const put = (one: Attachment): boolean => {
    let fits = true;
    onFiles((now) => { fits = glanceFilesFit([...now, one].map((x) => x.file)); return fits ? [...now, one] : now; });
    if (fits && !chat) onMode?.("agent");
    return fits;
  };
  /** Add one thing (a paste, the button) and say why when it cannot be. */
  const add = (what: () => Promise<Attachment> | Attachment) => reads(async () => {
    try { if (!put(await what())) setError(ATTACH_WORDS.tooMany); } catch (e) {
      // A refusal by the system ("not allowed") is not a sentence for a person; ours are.
      setError(forPerson(e) ?? `Mini could not read what you copied. Click in the box and press ${PASTE_KEY} instead.`);
    }
  });
  /** Add files, in the order they came. Those that cannot be are named, each with its reason; the others are added all the same. */
  const addFiles = (all: readonly Added[]) => reads(async () => {
    const said: string[] = [], out: string[] = [];
    let count = files.length;
    for (const f of all) {
      const name = fileName(f.name);
      if ("refused" in f) { said.push(`${name}: ${f.refused}`); continue; }
      if ("extra" in f || count >= GLANCE_FILES_MAX) { out.push(name); continue; }
      try {
        const one = await attachFile(f.blob, f.name);
        if (put(one)) count += 1; else said.push(`${name}: ${ATTACH_WORDS.full}`);
      } catch (e) { said.push(`${name}: ${await whyNot(e)}`); }
    }
    if (out.length) said.push(leftOut(out));
    setError(said.join("\n"));
  });
  const latest = useRef(addFiles);
  latest.current = addFiles;
  // The dialog closed. Taken once, by whichever view of the window is up.
  const picked = filesAnswer.value;
  useEffect(() => {
    if (!picked || !canAttach) return;
    filesAnswer.value = null;
    void latest.current(picked.map((f): Added => ("blob" in f ? f : f.reason === "too_many" ? { name: f.name, extra: true } : { name: f.name, refused: REFUSED[f.reason] })));
  }, [picked, canAttach]);
  // A file may be let go anywhere on the window: the box is a small thing to hit, and a miss must not open the file in the box's place.
  const [dragged, setOver] = useState(false);
  const over = dragged || (canAttach && filesOver.value);
  useEffect(() => {
    if (!canAttach) return;
    let out: ReturnType<typeof setTimeout> | undefined;
    const carries = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    // It is told again and again while a file is held here, and not when it leaves: silence means it left.
    const hold = (e: DragEvent) => { if (!carries(e)) return; e.preventDefault(); setOver(true); clearTimeout(out); out = setTimeout(() => setOver(false), 400); };
    const drop = (e: DragEvent) => { if (!carries(e)) return; e.preventDefault(); clearTimeout(out); setOver(false); const all = filesIn(e.dataTransfer); if (all.length) void latest.current(all); };
    window.addEventListener("dragover", hold); window.addEventListener("drop", drop);
    return () => { clearTimeout(out); window.removeEventListener("dragover", hold); window.removeEventListener("drop", drop); };
  }, [canAttach]);
  // A picture of the screen came back, or the system said no. Taken once, by whichever view of the window is up.
  const [unseen, setUnseen] = useState(false);
  const answer = pictureAnswer.value;
  useEffect(() => {
    if (!answer || !canAttach) return;
    pictureAnswer.value = null;
    setUnseen(!answer.ok && answer.reason === "not_allowed");
    if (answer.ok) void add(() => attachScreen(answer.blob));
    else if (answer.reason !== "not_allowed") setError(answer.reason === "too_large" ? ATTACH_WORDS.big : ATTACH_WORDS.screen);
  }, [answer, canAttach]);
  useEffect(() => { if (gone && canAttach) { setError(ATTACH_WORDS.gone); onGone?.(); } }, [gone, canAttach]);
  const can = !!text.trim() && !reading && !problem && !busy;
  // The box grows with its words, up to a few lines, then scrolls.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text, mode]);
  const send = async () => {
    if (busy && hold && text.trim() && !problem) { setHeld(!held); return; }
    if (busy && onBusy && text.trim() && !problem) { onBusy(); return; }
    if (!can || sending.current) return;
    sending.current = true;
    setError("");
    const r = await sendGlanceAct({ kind: "ask", to: mode, text: text.trim(), ...(bot && mode === "agent" ? { bot } : {}), ...(chat && files.length ? { files: files.map((f) => f.file) } : {}) });
    sending.current = false;
    if (r.ok) { onText(""); if (chat) onFiles(() => []); onSent?.(mode); } else setError(r.message || "That did not work.");
  };
  useEffect(() => {
    if (!held || busy) return;
    setHeld(false);
    if (hold === "done") void send();
  }, [held, busy, hold]);
  /** Held words, handed to the run that is going instead of waiting for its answer. It takes words only: with files they wait. */
  const nowToo = !files.length;
  const sendNow = async () => {
    if (sending.current || !text.trim() || problem) return;
    sending.current = true;
    setError("");
    const r = await sendGlanceAct({ kind: "steer", text: text.trim() });
    sending.current = false;
    if (r.ok) { setHeld(false); onText(""); inputRef.current?.focus(); } else setError(r.message || "That did not work.");
  };
  const step = (by: number) => { const at = modes.indexOf(mode), next = modes[(at + by + modes.length) % modes.length]; if (next) onMode?.(next); return next; };
  const ask = over ? "Let go to add it to your message" : chat && files.length ? `What should Mini do with ${files.length > 1 ? "them" : "it"}?` : hint ?? m.hint;
  return (
    <form class="mb-ask" data-mode={mode} data-over={over ? "" : undefined} aria-busy={reading || undefined} onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {chat && files.length > 0 && (
        <ul class="mb-files" aria-label="Sent with your message">
          {files.map((f) => (
            <li class="mb-file" key={f.id} data-look={f.look ? "" : undefined}>
              {f.src ? <img src={f.src} alt={f.look ? "The picture that goes with your message" : ""} /> : <Icon name={f.file.name === COPIED_TEXT ? "copy" : "doc"} size={14} />}
              <span class="mb-file-t">{f.file.name}</span>
              {f.note && <span class="mb-file-s num">{f.note}</span>}
              <IconButton icon="x" label={`Remove ${f.file.name}`} onClick={() => { onFiles((now) => now.filter((x) => x.id !== f.id)); inputRef.current?.focus(); }} />
            </li>
          ))}
        </ul>
      )}
      <textarea ref={inputRef} class="mb-ask-in" rows={1} value={text} placeholder={ask} aria-label={ask} spellcheck
        onInput={(e) => { setError(""); if (!e.currentTarget.value.trim()) setHeld(false); onText(e.currentTarget.value); }}
        onPaste={(e) => {
          if (!canAttach) return;
          const all = filesIn(e.clipboardData), words = e.clipboardData?.getData("text/plain") ?? "";
          // Words copied from a page or a sheet often carry a picture of themselves too: the words win. A file copied in a folder window
          // carries its name as words: the file wins.
          const picture = (f: Added) => "blob" in f && f.blob.type.startsWith("image/");
          const lines = words.split(/[\r\n]+/), named = (f: Added) => !!f.name && lines.some((l) => l === f.name || l.endsWith(`/${f.name}`) || l.endsWith(`\\${f.name}`));
          if (all.length && all.every((f) => picture(f) && !named(f))) {
            if (!words.trim()) { e.preventDefault(); for (const f of all) if ("blob" in f) void add(() => attachPicture(f.blob)); }
            else if (chat && words.length > GLANCE_PASTE_LONG) { e.preventDefault(); void add(() => attachText(words)); }
          } else if (all.length) { e.preventDefault(); void addFiles(all); }
          else if (chat && words.length > GLANCE_PASTE_LONG) { e.preventDefault(); void add(() => attachText(words)); }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void (busy && hold && nowToo && (e.metaKey || e.ctrlKey) ? sendNow() : send()); }
          else if (e.key === "ArrowUp" && !text && recall) { e.preventDefault(); onText(recall); }
          // ⌘1 to ⌘3 (Ctrl elsewhere) pick where the words go without leaving them.
          else if ((e.metaKey || e.ctrlKey) && /^[1-3]$/.test(e.key) && modes[Number(e.key) - 1]) { e.preventDefault(); onMode?.(modes[Number(e.key) - 1] as GlanceAskTo); }
        }} />
      <div class="mb-ask-row">
        {modes.length > 1 && onMode && (
          <div class="mb-modes" role="radiogroup" aria-label="What to do with your words">
            {modes.map((x) => (
              <button type="button" key={x} role="radio" aria-checked={x === mode} tabIndex={x === mode ? 0 : -1} class="mb-mode" data-on={x === mode ? "" : undefined}
                onClick={() => { onMode(x); inputRef.current?.focus(); }}
                onKeyDown={(e) => {
                  const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                  if (!by) return;
                  e.preventDefault(); e.stopPropagation();
                  const next = step(by);
                  const group = e.currentTarget.parentElement;
                  if (next) requestAnimationFrame(() => group?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
                }}>
                <Icon name={ASK_MODES[x].icon} size={13} />{ASK_MODES[x].label}
              </button>
            ))}
          </div>
        )}
        <span class="mb-ask-gap" />
        {chat && <AddMenu disabled={reading} onCopied={() => { void add(() => attachCopied()); }} />}
        {voice && onVoice && <IconButton icon="mic" label="Talk" onClick={() => { setError(""); void Promise.resolve(onVoice()).then((why) => { if (why) setError(why); }); }} />}
        {held && <><span class="mb-held" role="status">Sends when Mini is done</span>{nowToo && <Button size="sm" kind="ghost" title="Mini takes it into account in what it is doing now" onClick={() => { void sendNow(); }}>Send now</Button>}</>}
        {busy && (hold || onBusy)
          ? <button type="submit" class="mb-send" disabled={!text.trim() || !!problem} aria-pressed={held} aria-label="Send when Mini is done" title="Send when Mini is done"><Icon name={held ? "clock" : "send"} size={15} /></button>
          : <button type="submit" class="mb-send" disabled={!can} aria-label={bot ? "Send" : m.send} title={bot ? "Send" : m.send}><Icon name="send" size={15} /></button>}
      </div>
      {unseen && (
        <div class="mb-unseen" role="alert">
          <span class="t">Mini may not see your screen yet. Turn on Mini in System Settings, then quit Mini and open it again.</span>
          <Button size="sm" onClick={openPictureSettings}>Open System Settings</Button>
          <IconButton icon="x" label="Dismiss" onClick={() => { setUnseen(false); inputRef.current?.focus(); }} />
        </div>
      )}
      {(problem || error) && <div class="mb-err" role="alert">{problem || error}</div>}
    </form>
  );
}
