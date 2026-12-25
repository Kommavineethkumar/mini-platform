// What the team said about an app that is being made: the same rows for the person who tries it and for the one who makes it.
import { ago, Avatar, Button, Icon, TextArea } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { answerLines, olderAnswers } from "../core/teamAnswers";
import { pickLines, type TeamPick } from "../core/teamPicks";
import type { Spot } from "../core/teamSpots";
import { MAX_COMMENT, type TeamAnswer, type TeamComment } from "../core/teamApps";
import { workLine } from "../core/teamWork";
import { useEnterSend } from "./useEnterSend";

export interface TeamCommentsProps {
  comments: readonly TeamComment[];
  /** The version on screen: a comment on another one says which. */
  number: number;
  version: string;
  /** Show the part of the app that a comment is about. */
  onPart?: (c: TeamComment) => void;
  /** The marks on the app, whose numbers stand beside the comments, and the comments of the one that was pressed last. */
  spots?: readonly Spot[];
  lit?: { ids: readonly string[]; key: number };
  /** The maker's: put a comment in the box as a change to ask for, and tick it off. */
  onChange?: (c: TeamComment) => void;
  onDone?: (c: TeamComment, done: boolean) => void;
  /** Answer a comment; true once it went. */
  onReply?: (c: TeamComment, text: string) => Promise<boolean>;
  /** A teammate's: do what a comment asks for, in a copy of their own; and say that they don't after all. */
  onDo?: (c: TeamComment) => void;
  /** For a comment that suggests other words: show them in the app on screen, which can for those in `seeable`; and put them in the maker's
   *  own app, which has those in `worded`. */
  onSee?: (c: TeamComment) => void;
  seeable?: ReadonlySet<string>;
  seeing?: string;
  onWords?: (c: TeamComment) => void;
  worded?: ReadonlySet<string>;
  onLeave?: (c: TeamComment) => void;
  /** Take back a comment of one's own. */
  onUnsay?: (c: TeamComment) => void;
}

/** A comment with the answers to it, oldest first. An answer whose comment is gone stands by itself. */
export interface Thread { c: TeamComment; replies: TeamComment[] }
/** What is open first, oldest first, then what is done. */
export function threads(comments: readonly TeamComment[]): Thread[] {
  const ids = new Set(comments.filter((c) => !c.to).map((c) => c.id));
  const top = comments.filter((c) => !c.to || !ids.has(c.to)).map((c): Thread => ({ c, replies: c.to ? [] : comments.filter((r) => r.to === c.id) }));
  return [...top.filter((t) => !t.c.done), ...top.filter((t) => t.c.done)];
}

export function TeamComments({ comments, number, version, onPart, spots = [], lit, onChange, onDone, onUnsay, onReply, onDo, onLeave, onSee, seeable, seeing, onWords, worded }: TeamCommentsProps) {
  const [replying, setReplying] = useState<string | null>(null), [posted, setPosted] = useState("");
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => { if (lit) list.current?.querySelector("[data-lit]")?.scrollIntoView?.({ block: "nearest" }); }, [lit?.key]);
  // Closed by its own button or by sending: the keyboard goes back to the button that opened it.
  const close = (id: string) => { setReplying(null); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-reply="${CSS.escape(id)}"] button`)?.focus()); };
  return (<>
    <span class="sr-only" role="status">{posted}</span>
    <ul class="bd-says" aria-label="Comments" ref={list}>
      {threads(comments).map(({ c, replies }) => {
        const spot = spots.find((s) => s.ids.includes(c.id)), mark = spot && <b class="num">{spot.n}</b>;
        return (
        <li key={c.id} class="bd-say" {...(c.done ? { "data-done": "" } : {})} {...(lit?.ids.includes(c.id) ? { "data-lit": "" } : {})}>
          <Avatar name={c.face ?? c.by} size={24} />
          <div class="bd-say-body">
            <SayHead c={c} number={number} version={version} />
            {c.part && (onPart
              ? <button type="button" class="bd-say-part" title="Show this part in the app" onClick={() => onPart(c)}>{mark}{c.part.label}</button>
              : <span class="bd-say-part">{c.part.label}</span>)}
            <p class="bd-say-text">{c.text}</p>
            {c.work && <p class="muted small">{workLine(c.work)}</p>}
            {((onChange && !c.done) || seeable?.has(c.id) || onDo || onDone || onReply || (onUnsay && c.mine)) && (
              <div class="bd-say-acts">
                {onWords && c.words && !c.done ? <Button size="sm" disabled={worded?.has(c.id)} title="Changes only these words in your app, without a model" onClick={() => onWords(c)}>{worded?.has(c.id) ? "In your app" : "Use these words"}</Button>
                  : onChange && !c.done && <Button size="sm" label={`Change this: ${c.text}`} onClick={() => onChange(c)}>Change this</Button>}
                {onSee && seeable?.has(c.id) && <Button kind="ghost" size="sm" pressed={seeing === c.id} label={`See it in the app: ${c.text}`} onClick={() => onSee(c)}>See it in the app</Button>}
                {onDo && !c.done && (!c.work || (c.work.mine && !c.work.made)) && <Button size="sm" title="In a copy of your own, which you can suggest when it is ready" onClick={() => onDo(c)}>{c.work ? "Go on with it" : "I'll do this"}</Button>}
                {onLeave && c.work?.mine && !c.work.made && <Button kind="ghost" size="sm" label={`Leave it to others: ${c.text}`} onClick={() => onLeave(c)}>Leave it to others</Button>}
                {onReply && <span data-reply={c.id}><Button kind="ghost" size="sm" expanded={replying === c.id} label={`Reply: ${c.text}`} onClick={() => (replying === c.id ? close(c.id) : setReplying(c.id))}>Reply</Button></span>}
                {onDone && <Button kind="ghost" size="sm" label={`${c.done ? "Not done yet" : "Mark as done"}: ${c.text}`} onClick={() => onDone(c, !c.done)}>{c.done ? "Not done yet" : "Mark as done"}</Button>}
                {onUnsay && c.mine && <Button kind="ghost" size="sm" label={`Delete: ${c.text}`} onClick={() => onUnsay(c)}>Delete</Button>}
              </div>
            )}
            {replies.length > 0 && (
              <ul class="bd-say-replies" aria-label={`Replies to ${c.mine ? "you" : c.by}`}>
                {replies.map((r) => (
                  <li key={r.id}>
                    <SayHead c={r} number={number} version={version} />
                    <p class="bd-say-text">{r.text}</p>
                    {onUnsay && r.mine && <div class="bd-say-acts"><Button kind="ghost" size="sm" label={`Delete: ${r.text}`} onClick={() => onUnsay(r)}>Delete</Button></div>}
                  </li>
                ))}
              </ul>
            )}
            {onReply && replying === c.id && <ReplyBox to={c.mine ? "your comment" : c.by} onSend={async (text) => { setPosted(""); const went = await onReply(c, text); if (went) setPosted("Reply posted"); return went; }} onClose={() => close(c.id)} />}
          </div>
        </li>
        );
      })}
    </ul>
  </>);
}

/** Undo gives a number out again: a comment on the version that had it before says so. */
const onWhich = (c: TeamComment, number: number, version: string) => (c.number !== number ? `on version ${c.number}` : c.version !== version && `on an earlier version ${c.number}`);
const SayHead = ({ c, number, version }: { c: TeamComment; number: number; version: string }) => (
  <p class="bd-say-head"><b>{c.by}</b> <span class="muted small num">{[c.waiting ? "Waiting to send" : ago(c.at), c.from ? `on ${c.from === "You" ? "your" : `${c.from}'s`} version ${c.number}` : onWhich(c, number, version), c.done && (c.doneIn ? `done in version ${c.doneIn}` : "done")].filter(Boolean).join(", ")}</span></p>
);

/** What was typed on while `sent` was on its way: that stays in the box. */
export const unsent = (now: string, sent: string): string => (now.startsWith(sent) ? now.slice(sent.length).trimStart() : now);

/** Enter sends, as in the box for a comment. What was typed stays when it could not be sent. */
function ReplyBox({ to, onSend, onClose }: { to: string; onSend: (text: string) => Promise<boolean>; onClose: () => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), typed = useRef(text);
  typed.current = text;
  const send = () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    void onSend(text).then((went) => {
      const more = went ? unsent(typed.current, text) : typed.current;
      if (went && !more.trim()) { onClose(); return; }
      setText(more); setBusy(false);
    });
  };
  const box = useEnterSend(send);
  useEffect(() => { box.current?.querySelector("textarea")?.focus(); }, [box]);
  return (
    <div class="bd-say-reply" ref={box}>
      <TextArea ariaLabel={`Reply to ${to}`} rows={2} maxLength={MAX_COMMENT} value={text} onInput={setText} placeholder={`Reply to ${to}`} />
      <div class="bd-say-acts">
        <Button size="sm" kind="primary" disabled={busy || !text.trim()} onClick={send}>Send reply</Button>
        <Button size="sm" kind="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}

/** Which of two versions the team prefers, and who. Nothing before anyone has said. */
export function TeamPicked({ picks }: { picks: readonly TeamPick[] }) {
  const lines = pickLines(picks);
  if (!lines.length) return null;
  return <ul class="bd-answers" aria-label="Which version the team prefers">{lines.map((l) => <li key={l.version}><Icon name="check" size={14} /><span>{l.text}</span></li>)}</ul>;
}

/** Who says that this version looks good and who wants changes; what was said of an older one stands under it. Nothing when nobody has. */
export function TeamAnswers({ answers, version, number }: { answers: readonly TeamAnswer[]; version: string; number: number }) {
  const now = answerLines(answers, version), before = olderAnswers(answers, version, number);
  if (!now.length && !before.length) return null;
  return (
    <ul class="bd-answers" aria-label="What the team thinks">
      {now.map((l) => <li key={String(l.good)}><Icon name={l.good ? "check" : "edit"} size={14} /><span>{l.text}</span></li>)}
      {before.map((t) => <li key={t} class="muted small"><Icon name="history" size={14} /><span>{t}</span></li>)}
    </ul>
  );
}
