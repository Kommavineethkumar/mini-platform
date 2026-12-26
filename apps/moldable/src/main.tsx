import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./ui/App";
import { makeServices } from "./host";
import { moldTalkOn } from "./core/molds";
import { openRequest, type OpenRequest } from "./openPages";
import "./styles.css";

const root = document.getElementById("app")!;

mini.ready().then(async () => {
  mini.ui.setTitle("Moldable");
  const services = await makeServices();
  // Moldable's own Labs settings, followed live: a new render keeps the app's state and only changes what the labs show.
  // `{ page }` opens that notebook page, `{ newPage }` makes one, `{ file }` opens a file in Code and `{ play: true }` the
  // script in Play: when the view opens, and on every later hand-off
  // (`command view.params`).
  let open: (OpenRequest & { seq: number }) | undefined;
  const take = (p: unknown) => {
    const asked = openRequest(p);
    if (asked) open = { ...asked, seq: (open?.seq ?? 0) + 1 };
  };
  take(mini.view.params);
  const draw = () => render(<App services={services} labs={{ moldTalk: moldTalkOn(mini.settings) }} open={open} />, root);
  draw();
  mini.on("settings", draw);
  mini.on("command", (c: { name?: string; args?: unknown }) => {
    if (c?.name !== "view.params") return;
    const a = c.args as { params?: unknown } | undefined;
    take(a?.params ?? a);
    draw();
  });
}, (e: unknown) => {
  const p = document.createElement("p");
  p.className = "boot-error";
  p.textContent = e instanceof Error ? e.message : "Moldable could not start. Open it from Mini.";
  root.replaceChildren(p);
});
