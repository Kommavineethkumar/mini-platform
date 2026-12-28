import "@mini/kit";
import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { LinkConsumer } from "@mini/sdk/link";
import type { PresentedActivity } from "@mini/sdk/island";
import { parseVoiceSession, VOICE_SESSION_LINK, type VoiceCall } from "@mini/sdk/voice-session";
import { ModeClient } from "./core/modes";
import { clampVisible, escapeAction, wantedMode } from "./model/present";
import { addQuiet, readQuiet, withoutQuiet } from "./model/quiet";
import { VoiceFeed } from "./model/voiceFeed";
import { Dock } from "./ui/Dock";
import { Home } from "./ui/Home";
import { VoiceSurface } from "./ui/Voice";
import { watchPointParts } from "./pointParts";
import "./styles.css";

const root = document.getElementById("app")!;
const PRESENTER_FEATURES = ["actions", "compact", "expanded", "voice-surface", "stage"];

function Bar({ settings }: { settings: { current: Record<string, unknown> } }) {
  const [live, setLive] = useState<PresentedActivity[]>([]);
  const [hold, setHold] = useState(false);
  const [timers, setTimers] = useState(false);
  const [place, setPlace] = useState(false);
  const [add, setAdd] = useState(false);
  const [max, setMax] = useState(clampVisible(settings.current.maxVisible));
  const [vb, setVb] = useState(settings.current.voiceButton !== false);
  const [quiet, setQuiet] = useState(() => readQuiet(settings.current.quietApps));
  const [voiceUp, setVoiceUp] = useState(false);
  const [, bump] = useState(0);
  const feed = useRef(new VoiceFeed()).current;
  const modes = useRef(new ModeClient(mini.island)).current;
  const voice = useRef<LinkConsumer | null>(null);
  const collapse = useRef<(() => void) | null>(null);

  const call = (name: VoiceCall, args?: unknown) => { void voice.current?.call(name, args).catch(() => {}); };

  useEffect(() => {
    // ---- the activity list, from the shell; and the proof to the shell that this presenter is alive
    const offState = mini.island.onState((e) => { setLive(e.items); setHold(e.hold); setTimers(e.timers); setPlace(e.place === true); setAdd(e.add === true); });
    const presenter = mini.link.provide("island.activities", { version: "1.0.0", features: PRESENTER_FEATURES });
    const offSettings = mini.on("settings", (s: Record<string, unknown>) => { settings.current = s; setMax(clampVisible(s.maxVisible)); setVb(s.voiceButton !== false); setQuiet(readQuiet(s.quietApps)); });

    // ---- the voice session, from Voice
    const c = mini.link.consume(VOICE_SESSION_LINK, { range: "^1.0.0" });
    voice.current = c;
    const drive = () => {
      const want = wantedMode(modes.state.target, feed.open, c.status.state === "up");
      if (want) void modes.request(want).catch(() => { /* the shell would not make room: Voice's entry in the pill still tells the person */ });
    };
    const offStatus = c.on("status", (s) => { setVoiceUp(s.state === "up"); if (s.state === "down") feed.reset(); drive(); });
    const offData = c.on("state", (d) => { const p = parseVoiceSession(d); if (p) { feed.set(p); drive(); } });
    const offSig = c.on("signal", (v) => feed.push(v[0] ?? 0));
    const offMode = modes.subscribe(() => bump((n) => n + 1));

    // ---- commands from the shell: Esc and a click outside the card
    mini.handle("island.collapse", () => { collapse.current?.(); return { ok: true }; });
    mini.handle("voice.escape", () => {
      const a = escapeAction(modes.state.target, feed.open);
      if (a === "fold") void modes.request("bar").catch(() => {});
      else if (a === "end") call("end");
      return { ok: true };
    });
    return () => { offState(); presenter.close(); offSettings(); offStatus(); offData(); offSig(); offMode(); c.close(); voice.current = null; modes.dispose(); };
  }, []);

  const keepOff = (a: PresentedActivity) => {
    const next = addQuiet(quiet, { id: a.appId, name: a.appName });
    setQuiet(next);
    void mini.updateSettings({ quietApps: next }).catch(() => setQuiet(quiet));
  };
  const items = useMemo(() => withoutQuiet(live, quiet), [live, quiet]);
  const surface = modes.state.target !== "rest";
  return (
    <>
      <div class="surface" hidden={!surface}>{surface && <VoiceSurface feed={feed} modes={modes} call={call} openSettings={() => mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } })} />}</div>
      <div class="docked" hidden={surface}>
        <Dock items={items} max={max} voiceUp={voiceUp} voiceButton={vb} onStartVoice={() => call("start", { source: "button" })} collapse={collapse} hold={hold} timers={timers} place={place} add={add} onKeepOff={keepOff} />
      </div>
    </>
  );
}

mini.ready().then(
  () => {
    const settings = { current: (mini.settings ?? {}) as Record<string, unknown> };
    if (mini.view.id === "bar") {
      document.documentElement.classList.add("island");
      render(<Bar settings={settings} />, root);
      // The island's pill and Voice button, for "Change it by pointing" over the top bar's middle (pointParts.ts).
      watchPointParts();
      // The pill sits on the desktop picture, so under Liquid Glass it asks for glass behind it (nothing is sent in Classic).
      mini.glass.track();
    } else render(<Home settings={settings} />, root);
  },
  (e) => {
    root.innerHTML = "";
    const p = document.createElement("p");
    p.className = "boot-error";
    p.textContent = (e as { message?: string })?.message ?? String(e);
    root.append(p);
  },
);
