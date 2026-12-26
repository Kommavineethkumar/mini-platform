// The passwords a login had before, as a line of dates. Vault never gets the passwords themselves: one can be put back or forgotten by
// its date, and seen only in Settings, where secrets are shown. Read when it is unfolded, not before.
import { Button, Disclosure } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { refusalMessage } from "./approval";
import { changedAgo } from "./age";
import type { Item } from "./core";
import { focusFell } from "./focus";
import "./kept.css";

interface Earlier { since?: number; until: number }
/** The day, and the time as well while it is recent: two changes can be on one day. */
const day = (at: number) => Date.now() - at < 2 * 86_400_000 ? new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : new Date(at).toLocaleDateString(undefined, { dateStyle: "medium" });

export function History({ item, waitingOn, onChanged, openSettings }: {
  item: Item;
  waitingOn: <T>(work: Promise<T>) => Promise<T>;
  /** The login changed: read the list again and say this. */
  onChanged: (said: string) => Promise<void>;
  openSettings: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Earlier[] | null>(null);
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState<{ what: "back" | "forget"; until: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const count = item.earlierPasswords ?? 0;

  useEffect(() => {
    if (!open) return;
    let active = true;
    Promise.resolve().then(() => waitingOn(mini.vault.earlier(item.id))).then(a => { if (active) { setList(a.earlier); setProblem(""); } },
      error => { if (active) setProblem(refusalMessage(error, "The dates could not be read. Check that the vault is unlocked.")); });
    return () => { active = false; };
  }, [open, item.id, item.updatedAt, count]);
  useLayoutEffect(() => { if (!busy && focusFell()) (box.current?.querySelector<HTMLElement>(asking ? ".bin-keep" : ".past-row .btn") ?? box.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true }); }, [asking, busy, list]);

  if (!count) return null;
  async function go() {
    if (!asking || busy) return;
    const { what, until } = asking;
    setBusy(true); setProblem("");
    try {
      await waitingOn(what === "back" ? mini.vault.putBack(item.id, until) : mini.vault.forgetEarlier(item.id, { until }));
      setAsking(null);
      await onChanged(what === "back" ? `The earlier password is back on ${item.name}.` : "That earlier password is forgotten.");
    } catch (error) { setProblem(refusalMessage(error, "Nothing was changed. Check that the vault is unlocked and try again.")); } finally { setBusy(false); }
  }

  return <div ref={box} class="past">
    <Disclosure id="vault-past" title="Earlier passwords" sub={`${count} kept, in case you need one again`} open={open} onToggle={next => { setOpen(next); setAsking(null); }}>
      {problem && <p class="error" role="alert">{problem}</p>}
      {list && <ol class="past-line">
        <li class="past-row now"><div><strong>The password it has now</strong><span>{item.passwordChangedAt ? `Since ${day(item.passwordChangedAt)}` : "Date not known"}</span></div></li>
        {list.map(e => <li key={e.until} class="past-row">
          <div><strong title={new Date(e.until).toLocaleString()}>Until {day(e.until)}</strong><span>{e.since ? `Used from ${day(e.since)}, replaced ${changedAgo(e.until)}` : `Replaced ${changedAgo(e.until)}`}</span></div>
          {asking?.until === e.until ? <div class="past-ask" role="group" aria-label="Are you sure">
            <p>{asking.what === "back" ? "Put this one back? The one it has now is kept here in its place. The site itself does not change." : "Forget this one for good?"}</p>
            <div class="change-actions">
              <Button size="sm" kind={asking.what === "back" ? "primary" : "danger"} busy={busy} onClick={() => void go()}>{asking.what === "back" ? "Put it back" : "Forget it"}</Button>
              <Button size="sm" kind="ghost" class="bin-keep" onClick={() => setAsking(null)}>Cancel</Button>
            </div>
          </div> : <div class="change-actions">
            <Button size="sm" label={`Put back the password used until ${day(e.until)}`} onClick={() => setAsking({ what: "back", until: e.until })}>Put back</Button>
            <Button size="sm" kind="ghost" label={`Forget the password used until ${day(e.until)}`} onClick={() => setAsking({ what: "forget", until: e.until })}>Forget</Button>
          </div>}
        </li>)}
      </ol>}
      <p class="transfer-note">To see one, <button type="button" class="change-link" onClick={openSettings}>open Vault settings</button>, choose this login and press Show. Mini keeps the last 10.</p>
    </Disclosure>
  </div>;
}
