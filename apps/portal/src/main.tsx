import { render } from "preact";
import "@mini/kit";
import { installFocusKeeper } from "./focusKeeper";
import { boot, mini, plainError } from "./host";
import { watchPremended } from "./premended";
import { watchTouch } from "./touch";
import { Empty } from "@mini/kit";

const root = document.getElementById("app")!;
root.style.height = "100%";
document.documentElement.style.height = "100%";

// The shell says whether Pre-mended is on (premended.ts) right after the handshake, before the view loads: listen first.
watchPremended(mini);
// The same for What it can touch (touch.ts): a listing's access drawn as the map.
watchTouch(mini);
// Keyboard focus stays near where it was when its row or button goes away (focusKeeper.ts).
installFocusKeeper(document.body);

// Each view is its own chunk, fetched once the shell says which view this is: the topbar island never loads the sections.
async function start() {
  try {
    const init = await boot();
    if (init.view.id === "island") {
      const { IslandView } = await import("./Island");
      render(<IslandView />, root);
      return;
    }
    if (init.view.id === "invite-batch-checks") {
      const { InviteChecks } = await import("./InviteChecks");
      render(<InviteChecks />, root);
      return;
    }
    const params = (init.view.params ?? {}) as { section?: string };
    const { App } = await import("./app");
    render(<App initialSection={params.section} initialParams={params} />, root);
  } catch (e) {
    render(<div style={{ height: "100%", display: "grid", placeItems: "center" }}><Empty icon="warn" title="Portal could not start" sub={plainError(e)} /></div>, root);
  }
}
void start();
