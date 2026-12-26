import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import { REMINDER_ACTION, setReminder } from "./reminderAction";
import "./styles.css";

// The morning reminder on or off for an agent: here and not in App, so it is there when the first command arrives.
mini.handle(REMINDER_ACTION, setReminder);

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
