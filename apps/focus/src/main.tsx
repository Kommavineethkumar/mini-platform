import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import { watchSitesSwitch } from "./sitesSwitch";
import "./styles.css";
const explain = (e: unknown) => (e as { message?: string } | null)?.message || "Mini did not answer. Open this from inside Mini.";
const root = document.getElementById("app")!;
watchSitesSwitch();
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.append(p); },
);
