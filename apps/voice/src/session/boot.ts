// The `session` view: no pixels. It holds the controller (so the microphone and the session survive whatever view is open), provides
// `voice.session`, and answers the shell's commands and the actions other apps invoke.
import type { Mini } from "@mini/sdk";
import type { VoiceSessionState } from "@mini/sdk/voice-session";
import { parseTalkMarks, TALK_MARKS_COMMAND } from "@mini/types/talkPoint";
import type { AccessChange } from "@mini/types/accessChange";
import { LISTEN_COMMAND, parseSayIt, RETRY_COMMAND, SAY_COMMAND, SAYIT_COMMAND, SEND_COMMAND } from "@mini/types/sayIt";
import { MIC_CAP as MICROPHONE } from "../accessTaken";
import { VoiceController } from "../controller";
import { MESSAGES_KEY, readMessages } from "../core/messages";
import { readSettings } from "../core/settings";
import { READ_OUT_MAX, toSpeakable } from "../core/speechText";
import type { VoiceSettings } from "../core/types";
import type { Host } from "../platform/host";
import { Messenger } from "./messenger";
import { READING_ACTIVITY_ID, SessionProvider, type ActivityApi } from "./provider";
import { NOTHING } from "../words/lexicon";
import { shareWords } from "../words/share";
import { waitsForReading } from "./yieldVoice";
import { bootRecordings, RECORDING_ACTIVITY_ID } from "../recordings/boot";

const text = (v: unknown, n = 2000) => (typeof v === "string" ? v.slice(0, n) : "");

export function bootSession(mini: Mini, host: Host, settings: { current: VoiceSettings }) {
  const messenger = new Messenger({ store: mini.kv, now: () => Date.now(), after: host.platform.after, ask: (prompt, id, mustExist) => host.platform.ask!(prompt, id, mustExist), notify: (t) => mini.ui.toast(t) });
  host.platform.leave = (to, words) => messenger.leave(to, words);
  // Mini's own words wait for a text that is being read aloud to stop, so the two never talk at once.
  let provider: SessionProvider | null = null;
  host.platform.tts = waitsForReading(host.platform.tts, () => provider?.voiceFree() ?? null);
  // A talk with Mini needs the microphone that a recording has: the recording pauses first.
  const listen = host.platform.startRecording;
  host.platform.startRecording = async (o) => { await recordings.pause("talking"); return listen(o); };
  const listenInBrowser = host.platform.startWebSpeech;
  host.platform.startWebSpeech = (ctor, o) => { void recordings.pause("talking"); return listenInBrowser(ctor, o); };
  const ctl = new VoiceController(host.platform);
  let shortcut: VoiceSessionState["shortcut"] = { accelerator: settings.current.shortcut, supported: true, registered: false };
  const session = new SessionProvider({
    after: host.platform.after, ctl, settings: () => settings.current, now: () => Date.now(), shortcut: () => shortcut,
    recordings: (args) => recordings.call(args),
    kept: { forget: host.forgetOne, putBack: host.putBackOne },
    provide: (link, o) => mini.link.provide(link, o),
    activities: mini.activities as unknown as ActivityApi,
  });
  provider = session;
  const recordings = bootRecordings(mini, host.platform, settings, { talking: () => ctl.open && ctl.s.phase !== "error", stopReading: () => { session.stopReading(); }, signal: (v) => session.signalRecording(v) });
  const none = async () => [];
  shareWords(mini, (link, o) => mini.link.provide(link, o), { fixes: host.platform.wordFixes ?? none, team: host.platform.teamWords ?? none, taught: host.platform.taught ?? (async () => NOTHING) });
  void host.refreshAgent();
  void ctl.refreshChoice();
  // Messages kept from before (Mini was closed, or another view asked to send one again) are looked at now and whenever the list changes.
  const told = new Set<string>();
  const fromBots = async (say: boolean) => {
    for (const m of readMessages(await mini.kv.get(MESSAGES_KEY).catch(() => undefined))) {
      if (m.state !== "left" || told.has(m.id)) continue;
      told.add(m.id);
      if (say && !m.heard) mini.ui.toast(`${m.who} left you a voice message.`);
    }
  };
  void fromBots(false);
  void messenger.run();
  mini.on("storage.changed", (e) => { if (e.key === MESSAGES_KEY) { void messenger.run(); void fromBots(true); } });
  // "Keep my last 5 transcripts" off: nothing stays kept, also when it was turned off while Voice was not running.
  if (!settings.current.keepRecent) void host.forgetRecent();

  mini.on("settings", (s: Record<string, unknown>) => {
    const { keepRecent: kept, keepCount: many } = settings.current;
    settings.current = readSettings(s);
    // Turned off: what was kept is deleted at once.
    if (kept && !settings.current.keepRecent) void host.forgetRecent();
    else if (settings.current.keepCount < many) void host.trimRecent?.(settings.current.keepCount);
    shortcut = { ...shortcut, accelerator: settings.current.shortcut };
    void ctl.refreshChoice();
    session.refresh();
  });

  // What it can touch (Labs): the person took the microphone away on Mini's map, or put it back. The shell sends this only with
  // that switch on, and has already stopped any recording it held for Voice; the session stops listening and says why.
  mini.on("access", (c: AccessChange) => {
    if (c.lost.includes(MICROPHONE)) ctl.micTaken();
    else if (c.back.includes(MICROPHONE)) ctl.micBack();
  });

  // ---- commands from the shell (Voice button, the shortcut, the menu, Esc / ⌘. / ⇧⌘M while it has the keyboard)
  const source = (a: unknown) => { const s = (a as { source?: unknown } | null | undefined)?.source; return typeof s === "string" ? s.slice(0, 32) : "shell"; };
  mini.handle("voice.start", (a: unknown) => { void ctl.start(source(a)); return { ok: true }; });
  mini.handle("voice.press", (a: unknown) => { void ctl.press(source(a)); return { ok: true }; });
  mini.handle("voice.release", () => { ctl.release(); return { ok: true }; });
  mini.handle("voice.escape", () => { if (ctl.open) ctl.end(); return { ok: true }; });
  mini.handle("voice.mute", () => { ctl.toggleMute(); return { ok: true }; });
  mini.handle("voice.end", () => { ctl.end(); return { ok: true }; });
  // Talk and point (Labs): the shell's marks for the sentence being spoken; sent with the words when they go to the Agent.
  mini.handle(TALK_MARKS_COMMAND, (a: unknown) => { ctl.setMarks(parseTalkMarks(a)); return { ok: true }; });
  // Say it, see it (Labs): the shell's command bar takes the words while it is open; anything malformed gives them back to the Agent.
  mini.handle(SAYIT_COMMAND, (a: unknown) => { const m = parseSayIt(a); ctl.setSayIt(m?.on === true, m?.recorded); return { ok: true }; });
  mini.handle(LISTEN_COMMAND, (a: unknown) => { void ctl.listen(source(a)); return { ok: true }; });
  mini.handle(SEND_COMMAND, () => { void ctl.stop(); return { ok: true }; });
  mini.handle(RETRY_COMMAND, () => { ctl.retry(); return { ok: true }; });
  // The menu bar window has its answer read out, whole up to a length that is good to listen to: the rest is there to read.
  mini.handle(SAY_COMMAND, (a: unknown) => ctl.say(toSpeakable(text((a as { text?: unknown } | null)?.text, 8000), READ_OUT_MAX)));
  mini.handle("voice.shortcutStatus", (a: unknown) => {
    const x = (a ?? {}) as { accelerator?: unknown; supported?: unknown; registered?: unknown; reason?: unknown };
    shortcut = { accelerator: text(x.accelerator, 64) || settings.current.shortcut, supported: x.supported !== false, registered: x.registered === true, ...(typeof x.reason === "string" && x.reason ? { reason: x.reason.slice(0, 200) } : {}) };
    session.refresh();
    return { ok: true };
  });

  // ---- actions other apps (and the agent) may invoke
  const say = async (input: unknown) => {
    const r = await ctl.say(text((input as { text?: unknown } | null)?.text), "reply");
    return { spoken: r.spoken, ...(r.reason ? { reason: r.reason } : {}) };
  };
  mini.handle("voice.speak.v1", say);
  mini.handle("voiceisland.say.v1", say); // the retired Voice Island's name, so callers keep working
  const stop = () => { const was = ctl.open, read = session.stopReading(); ctl.end(); return { stopped: was || read }; };
  mini.handle("voice.stop.v1", stop);
  mini.handle("voiceisland.stop.v1", stop);

  // ---- the entries in the island: the session's End button, and Stop while a text is read aloud
  mini.activities.onAction((e) => { if (e.id === RECORDING_ACTIVITY_ID) void recordings.call({ op: "stop" }); else if (e.id === READING_ACTIVITY_ID) session.stopReading(); else if (e.action === "end") ctl.end(); return { ok: true }; });
  return { ctl, provider: session };
}
