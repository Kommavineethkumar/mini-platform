import { watchMakeApp } from "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import "./styles.css";

const root = document.getElementById("app") ?? document.body;
watchMakeApp(mini); // before the handshake: the shell may say it right after
mini.ready().then(
  () => render(<App />, root),
  (e: unknown) => { root.textContent = e instanceof Error ? e.message : String(e); root.className = "boot-error"; },
);
