// Starts the Look's Auto rules (state/autoLookRuntime.ts, docs/design/quick-style/DESIGN.md "Auto rules") without putting the
// runtime in the boot bundle: it is loaded only in the main window, once the core settings are read (so a rule is weighed
// against the saved theme), and only when Auto is on with at least one rule. Once started it stays (it idles with no timers
// or listeners when Auto is turned off).
import { effect } from "@preact/signals";
import { autoPref } from "./autoLook";
import { boot, isAuxiliaryWindow, isRuntimeWindow } from "./store";

let started = false;
export function startAutoLookWhenReady(): void {
  if (isRuntimeWindow || isAuxiliaryWindow || started) return;
  const off = effect(() => {
    const a = autoPref.value;
    if (boot.value.state !== "ready" || !a.enabled || !a.rules.length || started) return;
    started = true;
    queueMicrotask(() => off());
    void import("./autoLookRuntime").then((m) => m.startAutoLook()).catch((e) => console.warn("Mini could not start the Look's Auto rules.", e));
  });
}
