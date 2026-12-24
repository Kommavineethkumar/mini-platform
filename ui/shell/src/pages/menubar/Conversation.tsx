// The conversation in the menu bar window: what the person asked, what Mini answered, and the step it is on while it works. An approval
// the run waits for is answered right here, in the same row as everywhere else (GlanceSections.tsx).
import { useEffect, useRef } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { answerBlocks, type AnswerPart, type GlanceChat, type GlanceTurn } from "../../state/glanceChat";
import { sendGlanceAct } from "../../state/glancePresenter";

const Parts = ({ parts }: { parts: readonly AnswerPart[] }) => <>{parts.map((p, i) => (p.as === "b" ? <strong key={i}>{p.text}</strong> : p.as === "code" ? <code key={i}>{p.text}</code> : p.text))}</>;

function Answer({ text }: { text: string }) {
  return (
    <div class="mb-answer" data-selectable="">
      {answerBlocks(text).map((b, i) => (b.kind === "code" ? <pre key={i}>{b.text}</pre>
        : b.kind === "li" ? <div class="li" key={i}><span class="n num" aria-hidden="true">{b.n ? `${b.n}.` : "•"}</span><span><Parts parts={b.parts} /></span></div>
          : b.kind === "h" ? <div class="h" key={i}><Parts parts={b.parts} /></div> : <p key={i}><Parts parts={b.parts} /></p>))}
    </div>
  );
}

function Turn({ t }: { t: GlanceTurn }) {
  if (t.who === "you") return <div class="mb-you" data-selectable=""><span class="sr-only">You: </span>{t.text}</div>;
  const going = t.state === "working" || t.state === "waiting";
  if (going) {
    return (
      <div class="mb-going" data-state={t.state}>
        <span class="mb-going-dots" aria-hidden="true"><i /><i /><i /></span>
        <span class="t">{t.line}</span>
        {!!t.total && <span class="n num">{t.done ?? 0} of {t.total}</span>}
        <button type="button" class="btn sm" onClick={() => { void sendGlanceAct({ kind: "chat", op: "stop" }); }}>Stop</button>
      </div>
    );
  }
  return (
    <div class="mb-mini" data-state={t.state}>
      <span class="sr-only">Mini: </span>
      {t.state === "error" && <Icon name="warn" size={14} color="var(--warn-ink)" />}
      <Answer text={t.text} />
      {t.cut && <Button size="sm" onClick={() => { void sendGlanceAct({ kind: "open", target: "chat" }); }}>Read the rest in Mini</Button>}
    </div>
  );
}

export function Conversation({ chat }: { chat: GlanceChat }) {
  const end = useRef<HTMLDivElement>(null);
  const last = chat.turns[chat.turns.length - 1];
  // A new turn, and the start of a new answer, come into view; a long answer is read from its first line.
  useEffect(() => { (end.current?.previousElementSibling ?? end.current)?.scrollIntoView?.({ block: last?.who === "mini" && last.state === "done" ? "nearest" : "end" }); }, [chat.turns.length, last?.state]);
  return (
    <div class="mb-chat" role="log" aria-label="Conversation with Mini">
      {chat.turns.map((t) => <Turn key={t.id} t={t} />)}
      <div ref={end} />
    </div>
  );
}
