import { watchMakeApp } from "@mini/kit"; // design tokens + styles (light/dark follow the shell)
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { explain } from "./core";
import "./styles.css";

const root = document.getElementById("app")!;
watchMakeApp(mini); // before the handshake: the shell may say it right after
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.textContent = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.append(p); },
);
