import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import { messageOf } from "./shared";
import "./styles.css";
import "./repeat.css";
import "./quotes.css";
import "./client.css";

const root = document.getElementById("app");
if (root) {
  mini.ready().then(
    () => render(<App />, root),
    (e) => { const p = document.createElement("p"); p.className = "boot-error"; p.textContent = messageOf(e); root.replaceChildren(p); },
  );
}
