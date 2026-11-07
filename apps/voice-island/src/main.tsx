import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { IslandController } from "./controller";
import { ModeClient } from "./core/modes";
import { readSettings } from "./core/settings";
import type { VoiceSettings } from "./core/types";
import { createHost } from "./platform/host";
import { Home } from "./ui/Home";
import { Island } from "./ui/Island";
import "./styles.css";

const root = document.getElementById("app")!;

// The shell answers `hello` with where things stand: listen before `ready` so that message is not missed.
const modes = new ModeClient(mini.island);

const openModels = () => mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } });

mini.ready().then(
  () => {
    const settings = { current: readSettings(mini.settings) as VoiceSettings };
    const host = createHost(mini, () => settings.current);
    const bar = mini.view.id === "bar";
    const ctl = new IslandController(host.platform, { request: (m) => modes.request(m), target: () => modes.state.target });
    mini.on("settings", (s: Record<string, unknown>) => { settings.current = readSettings(s); void ctl.refreshChoice(); });

    if (!bar) {
      render(<Home ctl={ctl} host={host} settings={settings} />, root);
      return;
    }

    // ---- the island: commands from the shell (Voice button, shortcut, menu), and actions other apps invoke
    document.documentElement.classList.add("island");
    void host.refreshAgent();
    void ctl.refreshChoice();
    mini.on("command", (c: { name: string; args?: unknown }) => {
      const a = c.args as { source?: unknown } | null | undefined;
      const source = typeof a?.source === "string" ? a.source.slice(0, 32) : "shell";
      switch (c.name) {
        case "voice.start": void ctl.start(source); break;
        case "voice.press": void ctl.press(source); break;
        case "voice.release": ctl.release(); break;
        case "voice.escape": if (ctl.open) { if (modes.state.target === "stage") ctl.closeStage(); else ctl.end(); } break;
        case "voice.mute": ctl.toggleMute(); break;
        case "voice.end": ctl.end(); break;
      }
    });
    mini.handle("voiceisland.say.v1", async (input: { text?: string }) => {
      const r = await ctl.say(String(input?.text ?? ""), "reply");
      return { spoken: r.spoken, ...(r.reason ? { reason: r.reason } : {}) };
    });
    mini.handle("voiceisland.stop.v1", () => { const was = ctl.open; ctl.end(); return { stopped: was }; });
    render(<Island ctl={ctl} modes={modes} settings={settings} openSettings={openModels} />, root);
  },
  (e) => {
    root.innerHTML = "";
    const p = document.createElement("p");
    p.className = "boot-error";
    p.textContent = (e as { message?: string })?.message ?? String(e);
    root.append(p);
  },
);
