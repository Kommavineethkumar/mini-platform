import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import "./motion.css";
import "./motionAlign.css";
import { App } from "./App";
import { startMotionLab } from "./motion";
import "./styles.css";
// After styles.css, so Cards you can pick up (Labs) can lean the cards it draws.
import "./tactile.css";

const root = document.getElementById("app")!;
mini.ready().then(
  () => { startMotionLab(); render(<App />, root); },
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = e instanceof Error ? e.message : String(e); root.append(p); },
);
