// The conversation in the menu bar window: what the person asked, what Mini answered, and the step it is on while it works. An approval
// the run waits for is answered right here, in the same row as everywhere else (GlanceSections.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconSwapButton } from "@mini/kit";
import { answerBlocks, closeOpenMarks, type AnswerPart, type GlanceBot, type GlanceChat, type GlanceTurn } from "../../state/glanceChat";
import { COPIED_TEXT } from "../../state/glanceFiles";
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

/** What was sent with the words, by name: the pictures themselves are in the Agent's chat. */
const FileMarks = ({ files }: { files: NonNullable<GlanceTurn["files"]> }) => (
  <div class="mb-you-files">{files.map((f, i) => <span key={i}><Icon name={f.kind === "image" ? "image" : f.name === COPIED_TEXT ? "copy" : "doc"} size={12} />{f.name}</span>)}</div>
);

/** Copies the answer as it was written, Markdown and all. The icon turns into a tick for a moment, then the button is ready again. */
function Copy({ text }: { text: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { if (!failed) return; const t = setTimeout(() => setFailed(false), 1600); return () => clearTimeout(t); }, [failed]);
  return <IconSwapButton size={14} icon={failed ? "warn" : "copy"} activeIcon="check" label={failed ? "Could not copy" : "Copy the answer"} activeLabel="Copied"
    onClick={() => navigator.clipboard.writeText(text).then(() => { setFailed(false); }, () => { setFailed(true); return false; })} />;
}

/** `again`: the message to send once more, on the last turn when it failed or was stopped. */
function Turn({ t, last, again, who }: { t: GlanceTurn; last: boolean; again?: string; who?: GlanceBot }) {
  if (t.who === "you") return <div class="mb-you" data-selectable=""><span class="sr-only">You: </span>{t.files && <FileMarks files={t.files} />}{t.text}</div>;
  const going = t.state === "working" || t.state === "waiting";
  if (going) {
    return (
      <>
      {t.text && <div class="mb-mini" data-state="working"><span class="sr-only">{who?.title ?? "Mini"}: </span><Answer text={closeOpenMarks(t.text)} /></div>}
      <div class="mb-going" data-state={t.state}>
        <span class="mb-going-dots" aria-hidden="true"><i /><i /><i /></span>
        <span class="t">{t.line}</span>
        {!!t.total && <span class="n num">{t.done ?? 0} of {t.total}</span>}
        <button type="button" class="btn sm" onClick={() => { void sendGlanceAct({ kind: "chat", op: "stop" }); }}>Stop</button>
      </div>
      </>
    );
  }
  return (
    <div class="mb-mini" data-state={t.state}>
      <span class="sr-only">{who?.title ?? "Mini"}: </span>
      {t.state === "error" && <Icon name="warn" size={14} color="var(--warn-ink)" />}
      <Answer text={t.text} />
      {t.cut && <Button size="sm" onClick={() => { void sendGlanceAct({ kind: "open", target: "chat" }); }}>Read the rest in Mini</Button>}
      {last && t.state === "done" && !t.cut && <span class="mb-after"><Copy text={t.text} /></span>}
      {again && <Button size="sm" icon="refresh" onClick={() => { void sendGlanceAct({ kind: "ask", to: "agent", text: again, ...(who ? { bot: who.id } : {}) }); }}>Try again</Button>}
    </div>
  );
}

/** The person's last message, whole, or nothing when it was cut to fit. */
export const lastAsked = (chat: GlanceChat): string | undefined => { const t = chat.turns.filter((x) => x.who === "you").pop(); return t && !t.cut ? t.text : undefined; };

export function Conversation({ chat }: { chat: GlanceChat }) {
  const end = useRef<HTMLDivElement>(null);
  const last = chat.turns[chat.turns.length - 1];
  // What was sent with the words is not kept here, so sending the words alone once more would ask something else.
  const asked = chat.turns.filter((x) => x.who === "you").pop();
  const again = last?.who === "mini" && (last.state === "error" || last.state === "stopped") && !asked?.files ? lastAsked(chat) : undefined;
  // A new turn, and the start of a new answer, come into view; a long answer is read from its first line.
  useEffect(() => { (end.current?.previousElementSibling ?? end.current)?.scrollIntoView?.({ block: last?.who === "mini" && last.state === "done" ? "nearest" : "end" }); }, [chat.turns.length, last?.state]);
  // The end stays in view as an answer is written and as the box grows, unless the person has scrolled up to read.
  useEffect(() => {
    const body = end.current?.closest<HTMLElement>(".mb-body");
    const flow = body?.querySelector(".mb-flow");
    if (!body || !flow || typeof ResizeObserver === "undefined") return;
    let follow = true;
    const onScroll = () => { follow = body.scrollHeight - body.scrollTop - body.clientHeight < 40; };
    const ro = new ResizeObserver(() => { if (follow) body.scrollTop = body.scrollHeight; });
    body.addEventListener("scroll", onScroll, { passive: true });
    ro.observe(body); ro.observe(flow);
    return () => { ro.disconnect(); body.removeEventListener("scroll", onScroll); };
  }, []);
  return (
    <div class="mb-chat" role="log" aria-busy={chat.busy ? "true" : undefined} aria-label={`Conversation with ${chat.with?.title ?? "Mini"}`}>
      {chat.turns.map((t) => <Turn key={t.id} t={t} last={t === last} again={t === last ? again : undefined} who={chat.with} />)}
      <div ref={end} />
    </div>
  );
}
