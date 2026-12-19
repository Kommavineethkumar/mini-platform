// The run on the phone (labs.runcard; docs/design/mini-vision/mobile.html#live-run): a pinned card at the top of Remote for each
// running Agent run on the paired Mac. It names the pane or app the run works in, lists the plan's steps with the current one
// marked, and shows how far it is. Two things can be done from here: Stop, which is two presses on purpose ("Stop …? Edits so far
// stay on the Mac." then Stop run), and Steer, a small fixed set of chips; anything else is steered on the Mac. The phone only
// names the run and the chip; the Mac sends the chip's words through the Agent's own steer action as the person, and says here
// if that needs an approval. Nothing on a card approves anything. The pure part is ../runcard.ts.
//
// This is the Companion's web version of the card; the native Live Activity and ongoing notification need a native host.
import { useLayoutEffect, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { RemoteCommandResult } from "../protocol";
import {
  OWN_WORDS, STEER_CHIPS, STOP_BODY, headline, lastLine, newCmdId, percent, statusLine, stopQuestion,
  type ChipId, type RunCard, type RunCardDigest, type RunCardWire,
} from "../runcard";

export interface RunCardsProps {
  /** What the Mac publishes (null while the lab is off there: then nothing shows). */
  digest: RunCardDigest | null;
  /** The link to the Mac is up now. */
  online: boolean;
  send(params: RunCardWire): Promise<RemoteCommandResult>;
  haptic?(): void;
  /** Test hook: a press's id. */
  newId?: () => string;
}

export function RunCards({ digest, online, send, haptic, newId = newCmdId }: RunCardsProps) {
  if (!digest || digest.runs.length === 0) return null;
  return (
    <section class="rc" aria-label="Agent runs on your Mac">
      {digest.runs.map((c) => (
        <Card key={c.id} card={c} online={online} haptic={haptic} last={digest.last} newId={newId}
          send={(kind, cmd, chip) => send({ runcard: 1, kind, run: c.id, cmd, ...(chip ? { chip } : {}) })} />
      ))}
    </section>
  );
}

type Panel = "none" | "steer" | "stop";

function Card({ card, online, haptic, last, newId, send }: {
  card: RunCard; online: boolean; haptic?(): void; last: RunCardDigest["last"]; newId(): string;
  send(kind: RunCardWire["kind"], cmd: string, chip?: ChipId): Promise<RemoteCommandResult>;
}) {
  const [panel, setPanel] = useState<Panel>("none");
  // Both transport replies and the Mac's digest belong to the newest press from this phone.
  const [feedback, setFeedback] = useState<{ cmd: string; note: string; answer: RunCardDigest["last"] }>({ cmd: "", note: "", answer: null });
  const pct = percent(card);
  const stopping = card.state === "stopping";
  const visiblePanel = stopping || (panel === "steer" && !card.steer) ? "none" : panel;
  // A host update can invalidate the open panel. If controls return, require a fresh press.
  useLayoutEffect(() => {
    if (visiblePanel !== panel) setPanel(visiblePanel);
  }, [panel, visiblePanel]);
  const go = (kind: RunCardWire["kind"], chip?: ChipId) => {
    if (!online || stopping || (kind === "steer" && !card.steer)) return;
    haptic?.();
    setPanel("none");
    const cmd = newId();
    setFeedback({ cmd, note: kind === "stop" ? "Asking the Mac to stop the run…" : "Sending to the Mac…", answer: null });
    const settle = (note: string) => setFeedback((current) => current.cmd === cmd ? { ...current, note } : current);
    void send(kind, cmd, chip).then(
      (r) => settle(r.ok ? "" : r.error?.message ?? "The Mac did not take that."),
      () => settle("The Mac did not take that. Try again."),
    );
  };
  const open = (p: Panel) => { haptic?.(); setFeedback((current) => ({ ...current, note: "" })); setPanel(p); };
  const observed = feedback.cmd && last?.run === card.id && last.cmd === feedback.cmd ? last : null;
  const mayRemember = !!last && !card.private;
  // The host digest carries one global answer. A reply for another press must not blank the answer this card saw.
  useLayoutEffect(() => {
    if (!mayRemember) {
      setFeedback((current) => current.answer ? { ...current, answer: null } : current);
    } else if (observed) {
      setFeedback((current) => current.cmd !== observed.cmd || (current.answer?.state === observed.state && current.answer.say === observed.say)
        ? current : { ...current, answer: observed });
    }
  }, [mayRemember, observed]);
  const answer = observed ?? (mayRemember ? feedback.answer : null);
  const said = answer ? lastLine(answer) : feedback.note;
  return (
    <article class={`deck-sec rc-card st-${card.state}`} aria-label={`Agent run: ${card.title || headline(card)}`}>
      <div class="rc-head">
        <Icon name="agent" size={14} />
        <span class="rc-where">{card.where ? `Agent · ${card.where}` : "Agent"}</span>
        <span class="rc-pct num">{pct} %</span>
      </div>
      <strong class="rc-title">{headline(card)}</strong>
      <div class="rc-bar" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div>
      <p class="rc-status">{statusLine(card)}</p>
      {card.steps.length > 0 && (
        <ol class="rc-steps" aria-label="Plan">
          {card.steps.map((s, i) => (
            <li class={`rc-step ${s.state}`} aria-current={i === card.current ? "step" : undefined}>
              <span class="rc-mark" aria-hidden="true">{s.state === "done" ? "✓" : i === card.current ? "›" : "·"}</span>
              <span>{s.title || `Step ${i + 1}`}</span>
            </li>
          ))}
        </ol>
      )}

      {visiblePanel === "none" && !stopping && (
        <div class="rc-acts">
          {card.steer && <button type="button" class="tb-btn" disabled={!online} onClick={() => open("steer")}>Steer</button>}
          <button type="button" class="tb-btn danger" disabled={!online} onClick={() => open("stop")}><Icon name="stop" size={13} />Stop</button>
        </div>
      )}
      {visiblePanel === "steer" && (
        <fieldset class="rc-panel">
          <legend class="sl-note">Steer this run</legend>
          <div class="rc-chips">
            {STEER_CHIPS.map((c) => <button type="button" class="tb-btn rc-chip" disabled={!online} onClick={() => go("steer", c.id)}>{c.label}</button>)}
          </div>
          <p class="sl-note">{OWN_WORDS}</p>
          <button type="button" class="tb-btn" onClick={() => setPanel("none")}>Close</button>
        </fieldset>
      )}
      {visiblePanel === "stop" && (
        <div class="rc-panel" role="alertdialog" aria-label={stopQuestion(card)}>
          <strong>{stopQuestion(card)}</strong>
          <p class="rc-status">{STOP_BODY}</p>
          <div class="rc-acts">
            <button type="button" class="tb-btn" onClick={() => setPanel("none")}>Keep running</button>
            <button type="button" class="tb-btn rc-stop" disabled={!online} onClick={() => go("stop")}>Stop run</button>
          </div>
        </div>
      )}
      <p class={`rc-last${answer ? ` st-${answer.state}` : ""}`} role="status" aria-live="polite">{said}</p>
    </article>
  );
}
