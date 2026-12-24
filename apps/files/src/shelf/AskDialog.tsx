// "Ask for a file": what is needed, by when, and from whom. Teammates see it once "Ask" is pressed, and the dialog says so.
import { Banner, Button, DateField, Dialog, Field, Select } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { useFocusBack } from "../focus";
import { ASK_MAX, cleanAsk, dayOf, type Draft, isDay } from "./asks";
import { plural, type Person } from "./shelf";

export function AskDialog({ team, people, online, ask, words, onClose }: { team: string; people: readonly Person[]; online: boolean; ask: (draft: Draft) => Promise<void>; words: (e: unknown) => string; onClose: () => void }) {
  const [what, setWhat] = useState("");
  const [due, setDue] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const clean = cleanAsk(what), today = dayOf(Date.now()), past = isDay(due) && due < today, left = ASK_MAX - what.length;
  const who = people.find((p) => p.id === to);
  const ready = !!clean && !past && online && !busy;
  const go = async () => {
    if (!ready) return;
    setBusy(true);
    setError("");
    try { await ask({ what: clean, ...(due ? { due } : {}), ...(who ? { to: who } : {}) }); if (alive.current) onClose(); }
    catch (e) { if (alive.current) { setError(words(e)); setBusy(false); } else mini.ui.toastError(`“${clean}” was not asked: ${words(e)}`); }
  };
  return <Dialog title="Ask for a file" tells="shelf-says" width={420} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={() => void go()}>{busy ? "Asking…" : "Ask"}</Button></>}>
    <div class="shelf-share">
      <Field label="What do you need?" required value={what} placeholder="The March budget as a spreadsheet" disabled={busy} onInput={(text) => setWhat(text.slice(0, ASK_MAX))} onEnter={() => void go()}
        hint={left <= 20 ? `${plural(left, "character")} left` : undefined} />
      <DateField label="By when (optional)" value={due} min={today} disabled={busy} onInput={setDue} error={past ? "Pick today or a later day." : undefined} />
      {people.length > 0 && <Select label="Who (optional)" value={to} disabled={busy} onChange={setTo} options={[{ value: "", label: "Anyone" }, ...people.map((p) => ({ value: p.id, label: p.name }))]} />}
      <p id="shelf-says" class="shelf-says">Everyone who can open {team} will see this in Shared files, with your name{who ? `, not only ${who.name}` : ""}. No message is sent.</p>
      {!online && !busy && <p class="shelf-note" role="status">You are offline. You can ask when you are back online.</p>}
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
    </div>
  </Dialog>;
}
