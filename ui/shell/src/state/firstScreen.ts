// Work the first screen does not need: the code of the search bar and the command list, and the small listeners of later
// features. `whenIdle` alone cannot place it: WebKit has no `requestIdleCallback`, so its short delay ends while the window is
// still waiting for the host, and that code is then read before the first screen instead of after it.
import { effect } from "@preact/signals";
import { windowModule } from "../windowModule";
import { frameOpens } from "./frameTiming";
import { whenIdle } from "./idle";
import { boot, isAuxiliaryWindow } from "./store";

/** How long a window that is up waits for the app in front of it to finish opening. A page of Mini's own never says so, and an app may hang. */
export const FIRST_APP_WAIT_MS = 1500;

type Job = () => unknown;
const jobs: Job[] = [];
let up = false;
let running = false;
let watching = false;

/** One at a time, each in a quiet moment of its own, so a key or a press gets its turn between two of them. */
function next(): void {
  if (!up || running) return;
  const job = jobs.shift();
  if (!job) return;
  running = true;
  whenIdle(() => {
    const go = () => { running = false; next(); };
    void (async () => { await job(); })().then(go, go);
  });
}

function watch(): void {
  if (watching) return;
  watching = true;
  let timer: ReturnType<typeof setTimeout> | undefined, over = false, stop: (() => void) | undefined;
  const done = () => { over = true; clearTimeout(timer); stop?.(); up = true; next(); };
  stop = effect(() => {
    if (over || boot.value.state !== "ready" || (!isAuxiliaryWindow && !windowModule.value)) return;
    if (frameOpens.value.length) { done(); return; }
    timer ??= setTimeout(done, FIRST_APP_WAIT_MS);
  });
  if (over) stop();
}

/** Run `job` once the first screen is up and the app in front has opened. What it returns is waited for before the next one starts. */
export function afterFirstScreen(job: Job): void {
  jobs.push(job);
  watch();
  next();
}
