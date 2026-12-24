// What a person writes about a teammate's app (TeamAppView.tsx): a comment, also on one part of the app, or other words for that part.
import { Button, Chip, Field, TextArea } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";
import { MAX_COMMENT, type TeamPart } from "../core/teamApps";
import { MAX_REWORD, readWords } from "../core/teamWords";
import { useEnterSend } from "./useEnterSend";

export interface ComposerProps {
  text: string;
  onText: (t: string) => void;
  part: TeamPart | null;
  onUnpart: () => void;
  off: boolean;
  busy: boolean;
  pointing: boolean;
  onPointing: (on: boolean) => void;
  onSend: () => void;
  placeholder: string;
  /** Changes when the box should take the keyboard. */
  focus: number;
  /** The part's own words, where others can be suggested for them; and those that are being written, or null while a comment is. */
  own?: string;
  other: string | null;
  onOther: (words: string | null) => void;
  onSendOther: () => void;
}

/** Enter sends, as in the chat. */
export function Composer(p: ComposerProps) {
  const root = useRef<HTMLDivElement>(null), writing = p.own !== undefined && p.other !== null, was = useRef(writing);
  // The button that was pressed is gone, so the keyboard goes to the box that took its place.
  useEffect(() => {
    if (was.current === writing) return;
    was.current = writing;
    const box = root.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
    box?.focus(); if (writing) box?.select();
  }, [writing]);
  useEffect(() => { if (p.focus) root.current?.querySelector<HTMLElement>("textarea, input")?.focus(); }, [p.focus]);
  const ready = p.own !== undefined && p.other !== null && readWords({ was: p.own, to: p.other }) !== undefined;
  return (
    <div class="bd-team-say" ref={root}>
      {p.part && <Chip size="sm" removeLabel="Not about this part" onRemove={p.onUnpart}>{p.part.label}</Chip>}
      {writing ? (
        <>
          <Field label="Suggest other words" value={p.other ?? ""} disabled={p.off} hint="The app shows them while you type. Its maker can put them in with one press."
            onInput={(v) => p.onOther(v.slice(0, MAX_REWORD))} onEnter={() => { if (ready && !p.off && !p.busy) p.onSendOther(); }} />
          <div class="bd-team-say-foot">
            <Button kind="ghost" size="sm" onClick={() => p.onOther(null)}>Write a comment instead</Button>
            <Button kind="primary" size="sm" disabled={p.off || p.busy || !ready} onClick={p.onSendOther}>Suggest them</Button>
          </div>
        </>
      ) : <CommentBox {...p} />}
    </div>
  );
}

function CommentBox({ text, onText, off, busy, pointing, onPointing, onSend, placeholder, own, onOther }: ComposerProps) {
  const box = useEnterSend(onSend);
  return (
    <div class="bd-team-say" ref={box}>
      {own !== undefined && !off && <div><Button size="sm" title="They show in the app while you type" onClick={() => onOther(own)}>Suggest other words</Button></div>}
      <TextArea ariaLabel="Your comment" rows={3} maxLength={MAX_COMMENT} disabled={off} value={text} onInput={onText} placeholder={placeholder} />
      <div class="bd-team-say-foot">
        <Button kind="ghost" size="sm" icon="cursor" pressed={pointing} disabled={off} title="Press a part of the app, then say what you think of it." onClick={() => onPointing(!pointing)}>{pointing ? "Stop selecting" : "Select a part"}</Button>
        <Button kind="primary" size="sm" disabled={off || busy || !text.trim()} onClick={onSend}>Comment</Button>
      </div>
    </div>
  );
}
