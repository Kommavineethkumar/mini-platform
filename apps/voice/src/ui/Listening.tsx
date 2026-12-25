// The one place that says what is new from the team and reads it aloud (useListen.ts): messages and handoffs, one after another. While
// something is read it shows whose it is and the sentence, with pause, next and stop, and offers to answer the question that was read.
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { Button } from "@mini/kit";
import { pointOf } from "../core/teamHandoff";
import { shortOf } from "../core/teamSay";
import { useKeepFocus } from "@mini/kit/src/keepFocus";
import type { HandoffsView } from "./useHandoffs";
import type { Listen } from "./useListen";
import type { SaidView } from "./useSaid";

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Listen, or Stop while this one is read. The same button, so the keyboard stays on it. */
export function ListenButton({ listen, id, name, quiet }: { listen: Listen; /** Its key. */ id: string; /** What it is, after "Listen to". */ name: string; quiet?: boolean }) {
  const on = listen.at === id;
  if (!listen.can) return null;
  return <Button size="sm" kind={quiet ? "ghost" : ""} icon={on ? "stop" : "play"} disabled={!on && listen.busy} label={`${on ? "Stop reading" : "Listen to"} ${name}`} onClick={() => (on ? listen.stop() : listen.play([id]))}>{on ? "Stop" : "Listen"}</Button>;
}

/** What went wrong with the voice, and which service reads. */
export function ListenNotes({ listen }: { listen: Listen }) {
  if (listen.problem) return <p class="sub ho-note" role="alert">{listen.problem}</p>;
  return listen.can && listen.sentTo ? <p class="sub">{listen.sentTo} reads aloud. The text of what you listen to is sent there.</p> : null;
}

/** Words on the screen, marked while the voice says them and kept in view. */
export function Read({ on, children }: { on: boolean; children: ComponentChildren }) {
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (on && !document.activeElement?.closest("textarea, input")) el.current?.scrollIntoView?.({ block: "nearest" }); }, [on]);
  return <span ref={el} class={on ? "rd-s ho-read" : undefined} data-now={on ? "" : undefined} aria-current={on ? "true" : undefined}>{children}</span>;
}

/** Whether the line on who reads stands with what is new, and not over the messages. */
export const notesWithNews = ({ listen, news }: Pick<SaidView, "listen" | "news">) => listen.at !== "" || listen.over || news.keys.length > 0;

/** `offer`: the list is on screen, so what is new is offered; else this shows only while something is read, or asks for an answer. */
export function Listening({ v, handoffs, offer, foot, onAnswer }: { v: SaidView; handoffs?: HandoffsView; offer: boolean; /** It stands under an open message or handoff, and stays in view there. */ foot?: boolean; onAnswer: (handoff: string, question: string) => void }) {
  const { listen, news } = v, root = useRef<HTMLDivElement>(null);
  const m = v.list.find((x) => x.key === listen.at), h = handoffs?.list.find((x) => x.key === (listen.at || listen.asked?.handoff));
  const q = h && h.key === listen.asked?.handoff && handoffs?.canWrite ? h.questions.find((x) => pointOf("question", x.id) === listen.asked?.part && x.open && !x.answers.some((a) => a.mine)) : undefined;
  const on = listen.at !== "", isNew = offer && listen.can && news.keys.length > 0;
  // What had the keyboard went with the last of it.
  useKeepFocus(root, () => root.current?.querySelector<HTMLElement>(".btns button:not(:disabled)") ?? root.current?.querySelector<HTMLElement>("h2") ?? root.current?.closest(".vbody")?.querySelector<HTMLElement>(".ho-back, #say-title"));
  const by = (x: { mine: boolean; by: string }, what: string) => (x.mine ? `Your ${what}` : <>{what === "message" ? "Message" : "Handoff"} from <bdi>{x.by}</bdi></>);
  const shown = on || !!q || isNew || (offer && listen.over);
  return (
    <div ref={root} class="li-root" data-at={!shown ? "none" : foot ? "foot" : on || q ? "top" : undefined}>
      {shown && (
        <section class="vcard li-now" aria-labelledby="li-title">
          <div>
            <h2 class="title" id="li-title" tabIndex={-1}>{on ? (m ? by(m, "message") : h && by(h, "handoff")) : q && h ? <>That was the handoff from <bdi>{h.by}</bdi></> : isNew ? "New from your team" : "That was everything new"}</h2>
            {on ? (!m || m.forMe || listen.left > 0) && <p class="sub li-of">{h && !m && <bdi>{h.title}</bdi>}{m?.forMe && <span>For you</span>}{listen.left > 0 && <span class="num">{(m?.forMe || !m) && "· "}{listen.left} more after this</span>}</p>
              : !q && isNew && <p class="sub num">{[news.messages && count(news.messages, "message"), news.handoffs && count(news.handoffs, "handoff")].filter(Boolean).join(" and ")}</p>}
          </div>
          {(on ? listen.line : q?.text) && <p class="li-line" dir="auto">{on ? listen.line : q?.text}</p>}
          <div class="btns">
            {/* One button all the way through, so the keyboard stays on it. */}
            {(on || (isNew && !q)) && <Button key="play" icon={on && !listen.paused ? "pause" : "play"} disabled={listen.busy} onClick={() => (!on ? listen.play(news.keys, true) : listen.paused ? listen.goOn() : listen.pause())}>{!on ? "Listen to what is new" : listen.paused ? "Go on" : "Pause"}</Button>}
            {q && h && <Button key="answer" icon="mic" kind={on ? "" : "primary"} label={on && listen.part !== listen.asked?.part ? undefined : `Answer this question: “${q.text}”`} onClick={() => onAnswer(h.key, q.id)}>{on && listen.part !== listen.asked?.part ? <span dir="auto">Answer “{shortOf(q.text, 40)}”</span> : "Answer this question"}</Button>}
            {on && listen.left > 0 && <Button key="next" kind="ghost" icon="right" disabled={listen.busy} onClick={listen.next}>Next</Button>}
            {(on || q) && <Button key="stop" kind="ghost" icon={on ? "stop" : undefined} onClick={listen.stop}>{on ? "Stop" : "Close"}</Button>}
          </div>
          {offer && notesWithNews(v) && <ListenNotes listen={listen} />}
        </section>
      )}
      <div class="sr-only" role="status">{on ? (listen.paused ? "Paused." : "Reading aloud.") : listen.over ? "Finished reading." : ""}</div>
    </div>
  );
}
