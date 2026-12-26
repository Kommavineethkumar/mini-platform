// Asks Mini how good the saved passwords are (`vault/health`), again each time a login is added, changed or gone. The last answer
// stays while the next one is on its way, so nothing blinks, and goes with the vault: locked or out of sight, Vault holds nothing.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { refusalOf } from "./approval";
import type { Item } from "./core";
import { readHealth, type Health } from "./healthCore";

/** Several changes at once (an import, a delete and its reading) are one question. */
const REST_MS = 80;

export function useHealth(open: boolean, logins: Item[], ask: () => Promise<unknown>): { health: Health | null; /** Nothing is known yet, and an answer is on its way. */ reading: boolean; readAgain: () => void } {
  const [health, setHealth] = useState<Health | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const latest = useRef(ask);
  latest.current = ask;
  /** The person said no: Vault does not ask by itself again. */
  const refused = useRef(false);
  const print = useMemo(() => logins.map(login => `${login.id} ${login.updatedAt ?? ""}`).join("\n"), [logins]);
  useEffect(() => {
    if (!open || !print) { setHealth(null); setFailed(false); return; }
    if (refused.current) { setFailed(true); return; }
    let active = true;
    const read = () => {
      Promise.resolve().then(() => latest.current()).then(readHealth, (error: unknown) => { refused.current = !!refusalOf(error); return null; })
        .then(next => { if (active) { setHealth(next); setFailed(!next); } });
    };
    const timer = health ? setTimeout(read, REST_MS) : undefined;
    if (!health) read();
    return () => { active = false; clearTimeout(timer); };
  }, [open, print, again]);
  return { health: open ? health : null, reading: open && !health && !failed, readAgain: () => { refused.current = false; setFailed(false); setAgain(n => n + 1); } };
}
