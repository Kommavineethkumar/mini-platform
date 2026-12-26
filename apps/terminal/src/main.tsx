import { watchProjectDesk } from "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { watchPointParts } from "./pointParts";
import "./styles.css";

const root = document.getElementById("app")!;
// Projects (labs): which project the person is in, so its terminals are kept together (@mini/kit projectDesk.ts). Before the handshake.
watchProjectDesk(mini);
mini.ready().then(
  () => { render(<App />, root); watchPointParts(); },
  (e) => { const p = document.createElement("p"); p.className = "boot-error"; p.textContent = (e as Error).message; root.append(p); },
);
