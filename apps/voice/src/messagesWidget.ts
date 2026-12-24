// The "Voice messages" widget (CONTRACT § 3.7), pure: what the person has not heard yet, with a tick to say they have, what is on its
// way to a bot, and a box to leave a message for Mini without speaking. The words are the kept messages' own (core/messages.ts); a
// recording is never kept. Every row is private, so a shared or locked screen shows only how many there are.
import { firstChars } from "./core/recent";
import { messageLine, readMessages, spokenOf, unheard, type VoiceMessage } from "./core/messages";
import { VOICE_APP } from "./widgets";

const ROWS = 6;
const TITLE_MAX = 140;
const open = { app: VOICE_APP, view: "main" };

const oneLine = (s: string) => Array.from(s, (c) => (c < " " || c === "\u007f" ? " " : c)).join("").replace(/\s+/g, " ").trim();
const short = (s: string) => { const t = oneLine(s); return t.length > TITLE_MAX ? `${firstChars(t, TITLE_MAX - 1).trimEnd()}…` : t || "…"; };

function row(m: VoiceMessage) {
  const base = { id: m.id, time: m.at, private: true as const, open };
  if (unheard(m)) {
    return {
      ...base, title: short(spokenOf(m)), subtitle: m.state === "left" ? `From ${oneLine(m.who)}` : `${oneLine(m.who)} answered`, icon: "chat",
      action: { id: "voice.message.heard.v1", label: "Heard", icon: "check", input: { id: m.id }, done: "Marked as heard", undo: { id: "voice.message.heard.v1", input: { id: m.id, heard: false } } },
    };
  }
  const failed = m.state === "failed";
  return { ...base, title: short(m.text), subtitle: `To ${oneLine(m.who)}. ${oneLine(messageLine(m))}`, icon: failed ? "warn" : "clock", ...(failed ? { tint: "warn" as const } : {}) };
}

export function messagesWidget(raw: unknown, now = Date.now()) {
  const list = readMessages(raw);
  const fresh = list.filter(unheard);
  const under = list.filter((m) => m.state === "waiting" || m.state === "sending");
  // One that was not sent shows until a day has passed: after that it is history, and Voice still has it.
  const failed = list.filter((m) => m.state === "failed" && now - m.at < 24 * 60 * 60_000);
  const rows = [...fresh, ...failed, ...under];
  const base = {
    title: "Voice messages", updatedAt: now,
    add: { id: "voice.message.send.v1", label: "Leave a message for Mini", placeholder: "Message Mini", field: "text", done: "Message left. The answer will show here." },
  };
  const text = fresh.length ? `${fresh.length} new ${fresh.length === 1 ? "message" : "messages"}` : failed.length ? `${failed.length} not sent` : under.length ? `${under.length} on the way` : "Nothing new";
  const glance = { text, icon: "chat", ...(fresh.length ? { tint: "accent" as const } : failed.length ? { tint: "warn" as const } : {}) };
  if (!rows.length) return { kind: "empty" as const, ...base, empty: { text: "No new messages." }, glance };
  return {
    kind: "list" as const, ...base, items: rows.slice(0, ROWS).map(row),
    // The headline counts what the first rows are; the others may follow under them.
    value: fresh.length || failed.length || under.length, subtitle: fresh.length ? "new" : failed.length ? "not sent" : "on the way",
    glance,
  };
}
