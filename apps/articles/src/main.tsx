import { watchMakeApp } from "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { explain } from "./api";
import { App } from "./ui/App";
import "./styles.css";
import "./ui/front/front.css";
import "./ui/topics/topics.css";
import "./ui/page/page.css";

// Make an app from this (labs): whether an article's More menu offers it (ui/makeAppFrom.ts). Listen before the handshake, so the
// first word after it is heard.
watchMakeApp(mini);

const root = document.getElementById("app") ?? document.body;
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.replaceChildren(Object.assign(document.createElement("p"), { className: "boot-error", textContent: explain(e) })); },
);
