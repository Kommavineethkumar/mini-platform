import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import { REMINDER_ACTION, setReminder } from "./reminderAction";
import "./styles.css";
import "./calendar.css";
import "./payday.css";

// Registered here, not in App, so it is there when the first ask arrives. It waits for Mini, which has the settings.
mini.handle(REMINDER_ACTION, async (input: unknown) => { await mini.ready(); return setReminder(input); });

const root = document.getElementById("app");
if (root) {
  mini.ready().then(
    () => render(<App />, root),
    (e) => {
      const p = document.createElement("p");
      p.className = "boot-error";
      p.textContent = (e as { message?: string } | null)?.message || "Mini did not answer. Open this from inside Mini.";
      root.replaceChildren(p);
    },
  );
}
