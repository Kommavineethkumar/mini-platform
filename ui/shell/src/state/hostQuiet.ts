// Mini's host can stop answering without its connection closing (the computer is out of memory, the process is stuck): the events
// socket stays open, so `connection` says "online", and whoever stays in one app gets no word while everything they do hangs. So
// the window asks now and then whether Mini answers, and says so when it does not. What it asks changes nothing.
import { signal } from "@preact/signals";
import { visibleInterval } from "./visibleInterval";

/** True while Mini is connected but does not answer. */
export const hostQuiet = signal(false);

/** How often it is asked while the window can be seen, and how long an answer may take. Nothing is asked if Mini spoke by itself since. */
export const QUIET_ASK_MS = 5_000, QUIET_WAIT_MS = 4_000;
/** A wait that ends this much late was slept through, or the window itself was busy: it says nothing about Mini. */
const LATE_MS = 1_000;

export interface QuietOpts {
  /** Any quick answer from the host, refused or not. It may be left waiting for as long as the host is stuck. */
  ask: () => Promise<unknown>;
  /** A second way to be answered, tried before anything is said: the window may only have too many requests open. */
  sure: () => Promise<boolean>;
}

/** Watches from now on. `heard()`: something came from the host. Returns with `stop` to end it. */
export function watchHostQuiet({ ask, sure }: QuietOpts): { heard: () => void; stop: () => void } {
  let live = true, asking = false, heardAt = Date.now(), round = 0;
  const heard = () => { heardAt = Date.now(); round++; if (hostQuiet.peek()) hostQuiet.value = false; };
  const look = async () => {
    if (!live || asking || (!hostQuiet.peek() && Date.now() - heardAt < QUIET_ASK_MS / 2)) return;
    asking = true;
    const mine = ++round, due = Date.now() + QUIET_WAIT_MS;
    // The answer is heard whenever it comes, so the words go the moment Mini goes on. No connection at all is `connection`'s to say.
    const answer = ask().then(() => {}, () => {}).then(() => { if (live) heard(); return true; });
    const answered = await Promise.race([answer, new Promise<false>((r) => setTimeout(() => r(false), QUIET_WAIT_MS))]);
    if (!answered && Date.now() - due < LATE_MS && !(await sure()) && live && round === mine) hostQuiet.value = true;
    if (hostQuiet.peek()) await answer;
    asking = false;
  };
  const stopAsking = visibleInterval(() => void look(), QUIET_ASK_MS);
  return { heard, stop: () => { live = false; stopAsking(); hostQuiet.value = false; } };
}

/** Whether a new connection to `url` opens within `ms`. Closed again at once. */
export function opens(url: string, ms: number, WS: typeof WebSocket = WebSocket): Promise<boolean> {
  return new Promise((done) => {
    let socket: WebSocket;
    try { socket = new WS(url); } catch { done(false); return; }
    const end = (yes: boolean) => { clearTimeout(timer); socket.onopen = null; try { socket.close(); } catch { /* closed already */ } done(yes); };
    const timer = setTimeout(() => end(false), ms);
    socket.onopen = () => end(true);
  });
}
