// Pre-mended, STA-10: the full-window card for a window that could not start (words: hostLostModel.ts). App.tsx draws it in
// place of the old bare line when the last switch value this device read is on.
//
// For a host that did not answer, the card asks the host again by itself after 2, 4, 8 and 16 seconds and then every 30,
// at once on Try again, never while the window is hidden (it asks once it is shown). Asking is one status read; once the
// host answers, even with a refusal, the window starts again. A lost session or this window's own code reload only on the
// person's press. Nothing here sends or changes anything.
import { useEffect, useRef, useState } from "preact/hooks";
import { ErrorCard } from "@mini/kit";
import { api } from "../api/client";
import { reconnectDelay } from "../pages/common/fixPlanners";
import { mini } from "../state/mini";
import { bootWords, hostAnswered } from "./hostLostModel";

export interface HostLostProps {
  error: string;
  /** The window's own code did not load. */
  code?: boolean;
  /** Ask the host whether it answers. Defaults to one status read. */
  probe?: () => Promise<unknown>;
  /** Start the window again. Defaults to reloading it. */
  restart?: () => void;
}

export function HostLost({ error, code, probe = () => api.status(), restart = () => location.reload() }: HostLostProps) {
  const [since] = useState(() => Date.now());
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const [nextAt, setNextAt] = useState<number | undefined>(undefined);
  const [now, setNow] = useState(() => Date.now());
  const w = bootWords({ error, code, remote: mini()?.environment?.kind === "remote", tries, since });
  const tryNow = useRef<() => void>();
  const latest = useRef({ probe, restart });
  latest.current = { probe, restart };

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
      void out.then(() => ({ ok: true as const }), (e: unknown) => ({ ok: false as const, error: e })).then((r) => {
        running = false;
        if (!live) return;
        if (hostAnswered(r)) { latest.current.restart(); return; }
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

  const left = nextAt === undefined ? undefined : Math.max(1, Math.ceil((nextAt - now) / 1000));
  const next = w.retries
    ? <span class="mini-retry-in" aria-live="off"> {left !== undefined ? `It asks again in ${left} ${left === 1 ? "second" : "seconds"}.` : "Asking Mini’s host now."}</span>
    : null;
  const action = w.action.id === "retry"
    ? { label: busy ? "Trying again…" : w.action.label, icon: "refresh", onClick: () => tryNow.current?.(), disabled: busy }
    : { label: w.action.label, icon: "refresh", onClick: () => latest.current.restart() };
  return (
    <div class="boot" data-testid="host-lost">
      <div style={{ width: "100%", maxWidth: 520, textAlign: "left" }}>
        <ErrorCard title={w.title} level={1} happened={w.happened} safe={w.safe} todo={<>{w.todo}{next}</>} action={action} details={w.details} />
      </div>
    </div>
  );
}
