import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./ui/App";
import { makeServices } from "./host";
import { moldTalkOn } from "./core/molds";
import "./styles.css";

const root = document.getElementById("app")!;

mini.ready().then(async () => {
  mini.ui.setTitle("Moldable");
  const services = await makeServices();
  // Moldable's own Labs settings, followed live: a new render keeps the app's state and only changes what the labs show.
  const draw = () => render(<App services={services} labs={{ moldTalk: moldTalkOn(mini.settings) }} />, root);
  draw();
  mini.on("settings", draw);
}, (e: unknown) => {
  const p = document.createElement("p");
  p.className = "boot-error";
  p.textContent = e instanceof Error ? e.message : "Moldable could not start. Open it from Mini.";
  root.replaceChildren(p);
});
