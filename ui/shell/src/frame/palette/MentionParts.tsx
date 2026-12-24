// What shows of "@" in the launcher (mention.ts): the things in the question under the field, and beside the list what a thing
// is, or exactly what will be sent and where, before Return is pressed.
import type { ComponentChildren } from "preact";
import { Icon, enterWord } from "@mini/kit";
import type { ActionInfo, Context } from "@mini/types";
import type { PaletteItem } from "../../state/rank";
import { ANSWER_ROW_ID } from "./answerHere";
import { ASK_ID, asksSomething, goesOf, kindOf, nameOf, offeredOf } from "./mention";
import { Peek } from "./Peek";
import type { MentionState } from "./useMention";
import "./glance.css";
import "./mention.css";

export function MentionStrip({ mention }: { mention: MentionState }) {
  if (!mention.held.length && !mention.note) return null;
  return (
    <section class="pal-mentions" aria-label="Goes with your question">
      {mention.held.map((m) => (
        <span key={m.label} class="pal-seed" title={`${kindOf(m.hit)}: ${m.hit.title}`}>
          <Icon name={m.hit.kind === "note" ? "note" : m.hit.kind === "task" ? "kanban" : m.hit.kind === "event" ? "cal" : m.hit.kind === "tab" ? "globe" : m.hit.kind === "bookmark" ? "bookmark" : m.hit.kind === "chat" ? "agent" : "file"} size={12} />
          <span class="pal-seed-text" dir="auto">{nameOf(m)}</span>
          <button type="button" class="pal-seed-x" aria-label={`Take ${nameOf(m)} off your question`} onMouseDown={(e) => e.preventDefault()} onClick={() => mention.off(m)}><Icon name="x" size={11} /></button>
        </span>
      ))}
      {mention.note && <span class="pal-mentions-note" role="status">{mention.note}</span>}
    </section>
  );
}

/** Beside the list, in place of what the row would say by itself. Null when the row is none of these. */
export function mentionDetail(cur: PaletteItem | undefined, mention: MentionState, o: { q: string; mark: ComponentChildren; actions: readonly ActionInfo[]; locked: boolean; context?: Context }) {
  const hit = offeredOf(cur);
  if (!cur || (!hit && (!mention.held.length || (cur.id !== ASK_ID && cur.id !== ANSWER_ROW_ID)))) return null;
  const here = cur.id === ANSWER_ROW_ID, asks = asksSomething(o.q, mention.held);
  return (
    <div class="pal-detail">
      <div class="pal-detail-head">{o.mark}<div class="pal-detail-name"><div class="pal-detail-title" dir="auto">{hit ? cur.title : here ? "Answer here" : asks ? "Ask the agent" : "Write in the Agent"}</div>{hit && <div class="muted pal-detail-sub" dir="auto">{cur.sub}</div>}</div></div>
      {hit ? (
        <div class="pal-glance">
          <p>Press {enterWord()} to add it to your question. Goes along when you ask: {goesOf(hit).replace(/^Its/, "its")}.</p>
          <Peek key={cur.id} item={{ id: hit.id, kind: hit.kind, title: hit.title, data: hit }} query="" actions={o.actions} locked={o.locked} context={o.context} />
        </div>
      ) : (
        <div class="pal-glance">
          <section aria-label="What is sent">
            <h3>{here || asks ? "Sent to your AI model" : "Put in the message box"}</h3>
            {/* biome-ignore lint/a11y/noRedundantRoles: Safari drops the list from a list drawn without its own marks */}
            <ul role="list">
              {asks && <li><span class="pal-glance-what">Your question</span></li>}
              {mention.held.map((m) => <li key={m.label}><span class="pal-glance-what"><span dir="auto">{nameOf(m)}</span><span class="pal-glance-more">{kindOf(m.hit)}. {goesOf(m.hit)}.</span></span></li>)}
            </ul>
          </section>
          <p>{asks ? `Nothing is read or sent until you press ${enterWord()}.` : "You write your question there. Nothing is sent until you send it."} Of very long text only the start goes.</p>
          <p>{here ? "The reply shows here. It cannot use your apps, and nothing is saved here." : asks ? "The Agent opens beside your current view." : ""}</p>
        </div>
      )}
    </div>
  );
}
