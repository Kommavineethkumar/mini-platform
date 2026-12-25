// The copies of what Mini could not read: what each one is, bringing back what can be read in it, saving it as a file, deleting it.
import { BusyButton, Button, Dialog, ErrorNote, Skeleton } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { CopyOut } from "./copies";
import { beginsWithDate, dayInWords, dayOf } from "./days";
import { type Desk, messageOf, saveFile, spending } from "./shared";

export function CopiesDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [copies, setCopies] = useState<CopyOut[] | null>(null), [asked, setAsked] = useState<CopyOut | null>(null);
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [said, setSaid] = useState("");
  const kept = (c: CopyOut): string => { const day = dayInWords(dayOf(new Date(c.at)), desk.today); return `Kept ${beginsWithDate(day) ? "on " : ""}${day}.`; };
  /** Runs one step, says how it went and shows what is left. */
  async function step(id: string, work: () => Promise<string>): Promise<void> {
    setBusy(id);
    setError("");
    setSaid("");
    try {
      const message = await work(), left = (await spending.call("spending.copy.list.v1", {})).copies;
      if (!left.length && message) { onClose(); desk.tell(message); return; }
      setCopies(left);
      setSaid(message);
    } catch (e) { setError(messageOf(e)); } finally { setBusy(""); }
  }
  useEffect(() => { void step("", async () => ""); }, []);
  const back = (c: CopyOut) => step(c.id, async () => { const r = await spending.call("spending.copy.restore.v1", { id: c.id }); await desk.refresh(); return r.message; });
  const save = (c: CopyOut) => step(c.id, async () => {
    const f = await spending.call("spending.copy.file.v1", { id: c.id });
    if (!saveFile(f.name, f.text, "application/json")) throw new Error("The file could not be saved from this window.");
    return `Saved ${f.name}.`;
  });
  const drop = (c: CopyOut) => { setAsked(null); void step(c.id, async () => { const r = await spending.call("spending.copy.delete.v1", { id: c.id }); await desk.refresh(); return r.message; }); };

  return (
    <>
      <Dialog title="Kept copies" sub="Mini could not read all of these, so it kept them as they were." width={460} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
        <div class="copies">
          <ErrorNote error={error} />
          <p role="status">{said}</p>
          {!copies && !error && <Skeleton height={44} />}
          {copies?.length === 0 && <p class="muted">There are none.</p>}
          {copies?.map((c) => (
            <section key={c.id}>
              <h3>{c.what}</h3>
              <p class="muted">{`${kept(c)} ${c.says}`}</p>
              <div class="copy-acts">
                {c.back > 0 ? <BusyButton size="sm" label={`Bring back: ${c.what}`} busy={busy === c.id} onClick={() => void back(c)}>Bring back</BusyButton>
                  : <BusyButton size="sm" label={`Save as a file: ${c.what}`} busy={busy === c.id} onClick={() => void save(c)}>Save as a file</BusyButton>}
                <Button size="sm" kind="ghost" label={`Delete: ${c.what}`} onClick={() => setAsked(c)}>Delete</Button>
              </div>
            </section>
          ))}
        </div>
      </Dialog>
      {asked && (
        <Dialog title="Delete this copy?" sub={`${asked.what}. ${kept(asked)} What Mini cannot read in it is then gone for good. What is in Spending stays.`} width={380} onClose={() => setAsked(null)}
          footer={<><Button onClick={() => setAsked(null)}>Keep copy</Button><Button kind="danger" onClick={() => drop(asked)}>Delete copy</Button></>} />
      )}
    </>
  );
}
