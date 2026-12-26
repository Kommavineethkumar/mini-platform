import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import { watchBlockPress } from "./blockPress";
import { watchSitesSwitch } from "./sitesSwitch";
import "@mini/kit/src/parts/homeApp.css";
import "./styles.css";
const explain = (e: unknown) => (e as { message?: string } | null)?.message || "Mini did not answer. Open this from inside Mini.";
const root = document.getElementById("app")!;
// Before `mini.ready()`: a press on the island's entry can open Focus, and it comes right after the view is ready.
watchBlockPress(mini, (action) => mini.call(action, {}), (text) => mini.ui.toastError(text));
watchSitesSwitch();
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.append(p); },
);
