import { mini } from "@mini/sdk";
import { readSettings } from "./core/settings";
import type { VoiceSettings } from "./core/types";
import { createHost } from "./platform/host";
import { bootSession } from "./session/boot";
import { watchPointParts } from "./pointParts";

const root = document.getElementById("app")!;

mini.ready()
  .then(async () => {
    const settings = { current: readSettings(mini.settings) as VoiceSettings };
    const host = createHost(mini, () => settings.current);
    // The `session` view holds the microphone and the session; every other view only shows it (and works through the link).
    if (mini.view.id === "session") { bootSession(mini, host, settings); return; }
    const { mountUi } = await import("./ui/mount");
    mountUi(root, host, settings);
    watchPointParts();
  })
  .catch((e) => {
    root.innerHTML = "";
    const p = document.createElement("p");
    p.className = "boot-error";
    p.textContent = (e as { message?: string })?.message ?? String(e);
    root.append(p);
  });
