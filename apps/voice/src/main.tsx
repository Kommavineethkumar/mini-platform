import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { VoiceController } from "./controller";
import { readSettings } from "./core/settings";
import type { VoiceSettings } from "./core/types";
import { createHost } from "./platform/host";
import "./styles.css";

const root = document.getElementById("app")!;
mini.ready().then(
  () => {
    const settings = { current: readSettings(mini.settings) as VoiceSettings };
    const host = createHost(mini, () => settings.current);
    const ctl = new VoiceController(host.platform);
    render(<App ctl={ctl} host={host} settings={settings} />, root);
  },
  (e) => {
    root.innerHTML = "";
    const p = document.createElement("p");
    p.className = "boot-error";
    p.textContent = (e as { message?: string })?.message ?? String(e);
    root.append(p);
  },
);
