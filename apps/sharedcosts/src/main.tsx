import { watchContactPick } from "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import { messageOf } from "./shared";
import "./styles.css";

// "Choose from People" beside a box for names: heard before the handshake, so the first word on it is not missed.
watchContactPick(mini);

const root = document.getElementById("app");
if (root) {
  mini.ready().then(
    () => render(<App />, root),
    (e) => { const p = document.createElement("p"); p.className = "boot-error"; p.textContent = messageOf(e); root.replaceChildren(p); },
  );
}
