// Pre-mended, STA-10: the full-window card for a window that could not start (words: hostLostModel.ts). App.tsx draws it in
// place of the old bare line when the last switch value this device read is on.
//
// For a host that did not answer, the card asks the host again by itself after 2, 4, 8 and 16 seconds and then every 30,
// at once on Try again, never while the window is hidden (it asks once it is shown). Asking is one status read; once the
// host answers, even with a refusal, the window starts again: once by itself in a minute, so a window that comes straight
// back to this card with the host answering stops there and offers Reload, and never reloads in a loop. An ask that gets
// no reply in ten seconds counts as no answer. A lost session or this window's own code reload only on the person's
// press. Nothing here sends or changes anything.
import { useEffect, useRef, useState } from "preact/hooks";
import { ErrorCard } from "@mini/kit";
import { api } from "../api/client";
import { reconnectDelay } from "../pages/common/fixPlanners";
import { mini } from "../state/mini";
import { PROBE_TIMEOUT_MS, bootWords, hostAnswered, mayRestart } from "./hostLostModel";
import { BootDrag } from "./WindowCaption";

type Store = Pick<Storage, "getItem" | "setItem">;
function sessionStore(): Store | undefined {
  try { return window.sessionStorage; } catch { return undefined; }
}

export interface HostLostProps {
  error: string;
  /** The window's own code did not load. */
  code?: boolean;
  /** Ask the host whether it answers. Defaults to one status read. */
  probe?: () => Promise<unknown>;
  /** Start the window again. Defaults to reloading it. */
  restart?: () => void;
  /** Where the card notes that it started the window again by itself. Defaults to this window's session storage. */
  store?: Store;
}

export function HostLost({ error, code, probe = () => api.status(), restart = () => location.reload(), store }: HostLostProps) {
  const [since] = useState(() => Date.now());
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const [answered, setAnswered] = useState(false);
  const [nextAt, setNextAt] = useState<number | undefined>(undefined);
  const [now, setNow] = useState(() => Date.now());
  const w = bootWords({ error, code, remote: mini()?.environment?.kind === "remote", tries, since, answered });
  const tryNow = useRef<() => void>();
  const latest = useRef({ probe, restart, store });
  latest.current = { probe, restart, store };

  useEffect(() => {
    if (!w.retries) return undefined;
    let live = true, running = false, waiting = false, attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      const ms = reconnectDelay(attempt++);
      setNextAt(Date.now() + ms);
      timer = setTimeout(run, ms);
    };
    function run() {
      if (!live || running) return;
      if (document.visibilityState === "hidden") { waiting = true; return; }
      clearTimeout(timer);
      running = true;
      setBusy(true);
      setNextAt(undefined);
      let out: Promise<unknown>;
      try { out = Promise.resolve(latest.current.probe()); } catch (e) { out = Promise.reject(e); }
      let late: ReturnType<typeof setTimeout> | undefined;
      const slow = new Promise<never>((_, no) => { late = setTimeout(() => no(new Error("no answer")), PROBE_TIMEOUT_MS); });
      void Promise.race([out, slow]).then(() => ({ ok: true as const }), (e: unknown) => ({ ok: false as const, error: e })).then((r) => {
        clearTimeout(late);
        running = false;
        if (!live) return;
        if (hostAnswered(r)) {
          if (mayRestart(latest.current.store ?? sessionStore())) latest.current.restart();
          else { setBusy(false); setAnswered(true); }
          return;
        }
        setBusy(false);
        setTries((n) => n + 1);
        schedule();
      });
    }
    const again = () => { attempt = 0; run(); };
    tryNow.current = again;
    const shown = () => { if (waiting && document.visibilityState !== "hidden") { waiting = false; run(); } };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", shown);
    schedule();
    return () => { live = false; clearTimeout(timer); window.removeEventListener("online", again); document.removeEventListener("visibilitychange", shown); tryNow.current = undefined; };
  }, [w.retries]);

  useEffect(() => {
    if (nextAt === undefined) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [nextAt]);

  // The disabled "Trying again…" button lets go of the keyboard focus (it falls to <body>). When the ask ends, the
  // focus goes back to the card's button, unless the person has since put it somewhere else.
  const box = useRef<HTMLDivElement>(null);
  const wasBusy = useRef(false);
  useEffect(() => {
    const ended = wasBusy.current && !busy;
    wasBusy.current = busy;
    if (!ended) return;
    const at = document.activeElement;
    if (at && at !== document.body) return;
    box.current?.querySelector<HTMLButtonElement>(".mini-fail-acts button:not(:disabled)")?.focus({ preventScroll: true });
  }, [busy]);

  const left = nextAt === undefined ? undefined : Math.max(1, Math.ceil((nextAt - now) / 1000));
  const next = w.retries
    ? <span class="mini-retry-in" aria-live="off"> {left !== undefined ? `It asks again in ${left} ${left === 1 ? "second" : "seconds"}.` : "Asking Mini’s host now."}</span>
    : null;
  const action = w.action.id === "retry"
    ? { label: busy ? "Trying again…" : w.action.label, icon: "refresh", onClick: () => tryNow.current?.(), disabled: busy }
    : { label: w.action.label, icon: "refresh", onClick: () => latest.current.restart() };
  return (
    <div class="boot" data-testid="host-lost">
      <BootDrag />
      <div ref={box} role="status" style={{ width: "100%", maxWidth: 520, textAlign: "left" }}>
        <ErrorCard title={w.title} level={1} happened={w.happened} safe={w.safe} todo={<>{w.todo}{next}</>} action={action} details={w.details} focusAction />
      </div>
    </div>
  );
}
