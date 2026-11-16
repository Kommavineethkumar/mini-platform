import { render } from "preact";
import "@mini/kit";
import "./portal.css";
import "./stage.css";
import { boot } from "./host";
import { App } from "./app";
import { Empty } from "@mini/kit";

const root = document.getElementById("app")!;
root.style.height = "100%";
document.documentElement.style.height = "100%";

async function start() {
  try {
    const init = await boot();
    const params = (init.view.params ?? {}) as { section?: string };
    render(<App viewId={init.view.id} initialSection={params.section} />, root);
  } catch (e) {
    render(<div style={{ height: "100%", display: "grid", placeItems: "center" }}><Empty icon="warn" title="Portal could not start" sub={(e as Error).message} /></div>, root);
  }
}
void start();
