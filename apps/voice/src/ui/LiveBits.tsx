// Parts of Voice's Live view (ui/Main.tsx): the closing countdown (VOI-02), the status card with provider and shortcut, and the history
// rows with Replay and Stop (VOI-06). Everything goes through the `voice.session` calls Voice already answers (`say`, `end`, `keep`).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Kbd, LinkButton, Pill, ago } from "@mini/kit";
import { closingSeconds, type VoiceCall, type VoiceSessionState } from "@mini/sdk/voice-session";
import { CLOSING_WARN_MS, KEEP_LABEL, closingAnnouncement, historyId, replayMessage } from "../core/liveBits";

type Call = (name: VoiceCall, args?: unknown) => Promise<unknown>;

/**
 * "Closing in N s" during the last stretch of silence, with Keep listening. The number is shown, not read out every second: a polite
 * live region says when the countdown starts and at a few marks. The draining bar is left out when motion is reduced.
 */
export function ClosingCountdown({ closesAt, call, now = Date.now }: { closesAt: number | null; call: Call; now?: () => number }) {
  const [t, setT] = useState(now);
  const [said, setSaid] = useState("");
  const shown = useRef<{ at: number | null; left: number | null }>({ at: null, left: null });
  useEffect(() => {
    if (closesAt === null) return;
    setT(now());
    const id = setInterval(() => setT(now()), 250);
    return () => clearInterval(id);
  }, [closesAt]);
  const left = closingSeconds(closesAt, t);
  useEffect(() => {
    if (left === null) { shown.current = { at: null, left: null }; setSaid(""); return; }
    const first = shown.current.at !== closesAt;
    if (!first && shown.current.left === left) return;
    shown.current = { at: closesAt, left };
    const line = closingAnnouncement(left, first);
    if (line) setSaid(line);
  }, [closesAt, left]);
  if (closesAt === null || left === null) return null;
  const frac = Math.max(0, Math.min(1, (closesAt - t) / CLOSING_WARN_MS));
  return (
    <section class="vcard closing" aria-label="Closing soon" data-mini-region="talk/closing" data-mini-region-label="Closing countdown">
      <div class="rowflex">
        <div class="grow">
          <div class="title num" aria-hidden="true">Closing in {left} s</div>
          <div class="sub">90 seconds of quiet ends the session.</div>
        </div>
        <Button size="sm" kind="primary" icon="mic" onClick={() => void call("keep")}>Keep listening</Button>
      </div>
      <div class="closing-bar" aria-hidden="true"><i style={{ transform: `scaleX(${frac})` }} /></div>
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{said}</span>
    </section>
  );
}

function statusPill(s: VoiceSessionState) {
  if (s.phase === "off") return <Pill kind="ok" dot>Ready</Pill>;
  if (s.phase === "error") return <Pill kind="danger" dot>{s.status || "Needs attention"}</Pill>;
  if (s.phase === "listening") return <Pill kind="progress" dot>{s.status || "Listening"}</Pill>;
  return <Pill dot>{s.status || "Open"}</Pill>;
}

/** Status, provider and shortcut at a glance; each of the last two opens the Voice setting that changes it. */
export function StatusCard({ s, shortcut, onSettings }: { s: VoiceSessionState; shortcut: string; onSettings: (row: "shortcut" | "provider") => void }) {
  return (
    <section class="vcard vstatus" aria-label="Voice status" data-mini-region="talk/status" data-mini-region-label="Voice status">
      <dl class="vkv">
        <div><dt>Status</dt><dd>{statusPill(s)}</dd></div>
        <div><dt>Provider</dt><dd><span class="vkv-v">{s.engineLabel || "Automatic"}</span><LinkButton onClick={() => onSettings("provider")}>Change provider</LinkButton></dd></div>
        <div><dt>Shortcut</dt><dd><span class="vkv-v"><Kbd>{shortcut}</Kbd></span><LinkButton onClick={() => onSettings("shortcut")}>Change shortcut</LinkButton></dd></div>
      </dl>
    </section>
  );
}

/**
 * What was asked lately. Each row: Replay (Mini's answer, spoken again through the same path as any reply, `say`), Stop (only on the
 * session that is still open, `end`) and Open Agent. The outcome is said politely in one place.
 */
export function HistoryList({ s, call, pill, onOpenAgent, onKeep }: { s: VoiceSessionState; call: Call; pill: (agent: string | null) => preact.ComponentChildren; onOpenAgent: () => void; onKeep?: (heard: string) => void }) {
  const [msg, setMsg] = useState("");
  if (s.history.length === 0) return null;
  const openId = s.phase === "off" ? "" : historyId(s.n);
  const replay = async (reply: string) => {
    setMsg("Replaying…");
    const r = (await call("say", { text: reply })) as { spoken?: boolean; reason?: string } | undefined;
    setMsg(replayMessage(r));
  };
  const stop = async () => { await call("end"); setMsg("Stopped. The session is closed."); };
  return (
    <>
      <div class="cap">Recent</div>
      <ul class="history" aria-label="Recent requests">
        {s.history.map((h) => (
          <li key={h.id}>
            <div class="q">{h.text}</div>
            {h.reply && <div class="a faint">{h.reply}</div>}
            <div class="meta">
              {pill(h.agent)}<span class="faint num">{ago(h.at)}</span><span style={{ flex: 1 }} />
              {h.reply && <Button size="sm" kind="ghost" icon="speaker" label={`Replay the answer to “${h.text}”`} onClick={() => void replay(h.reply)}>Replay</Button>}
              {h.id === openId && <Button size="sm" kind="ghost" icon="stop" label={`Stop the session for “${h.text}”`} onClick={() => void stop()}>Stop</Button>}
              {onKeep && h.text.trim() && <Button size="sm" kind="ghost" icon="note" label={`Keep “${h.text}” in Notes`} onClick={() => onKeep(h.text)}>{KEEP_LABEL}</Button>}
              <LinkButton onClick={onOpenAgent}>Open Agent</LinkButton>
            </div>
          </li>
        ))}
      </ul>
      <p class="hist-status faint" role="status" aria-live="polite">{msg}</p>
    </>
  );
}
