// The top bar's "Reconnecting…" and "Mini is not answering", for somebody who listens. The words in the bar come and go together with
// their place, and a place that arrives with its words is not read out; in a layout without the bar there are none at all. So both the
// trouble and its end are said here. Only trouble that lasts: a window that wakes up connects again within the moment.
import { effect } from "@preact/signals";
import { announce } from "./announce";
import { connection } from "./connection";
import { hostQuiet } from "./hostQuiet";

export const HOST_SAID_MS = 2000;
export const HOST_AWAY = "Mini is not answering. It connects again by itself.";
export const HOST_LATE = "Mini is not answering. What you do now waits until it does.";
export const HOST_BACK = "Mini is answering again.";

/** Follows the connection and says it. Returns the function that stops. */
export function sayHost(): () => void {
  let said = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const words = () => (connection.value === "reconnecting" ? HOST_AWAY : hostQuiet.value ? HOST_LATE : "");
  const stop = effect(() => {
    const now = words();
    if (!now) {
      clearTimeout(timer); timer = undefined;
      if (said) announce(HOST_BACK, { key: "host" });
      said = false;
    } else if (!said) timer ??= setTimeout(() => { timer = undefined; said = true; announce(words(), { key: "host" }); }, HOST_SAID_MS);
  });
  return () => { stop(); clearTimeout(timer); };
}
