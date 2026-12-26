// The few things the person always has, like salt: left out of shopping, and never asked for when they look for what to cook.
import { Button, Chip, Dialog, ErrorNote, Field, useListMotion } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { call, type Desk, words } from "./api";
import { focusSoon } from "./parts";
import { capital } from "./shopping";

/** What the person always has: each change is saved as it is made. */
export function BasicsDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [items, setItems] = useState<string[] | null>(null), [text, setText] = useState(""), [error, setError] = useState("");
  /** For a screen reader only: the names below show it. */
  const [said, setSaid] = useState("");
  const form = useRef<HTMLFormElement>(null), chips = useRef<HTMLDivElement>(null);
  useListMotion(chips, items ?? [], { selector: ":scope > *", ready: !!items });
  useLayoutEffect(() => { call("cookbook.basics.get.v1", {}).then((r) => setItems(r.items), (e: unknown) => setError(words(e))); }, []);
  const focusField = (): void => focusSoon(() => form.current?.querySelector("input"));
  async function save(next: string[], done: string): Promise<void> {
    try { setItems((await call("cookbook.basics.set.v1", { items: next })).items); setError(""); setSaid(done); await desk.refresh(); } catch (e) { setError(words(e)); }
    focusField();
  }
  const typed = text.split(",").map((t) => capital(t.trim())).filter(Boolean);
  return (
    <Dialog title="Always at home" sub="These are left out when dishes are added to shopping. You can still type one onto the list." width={420} typed={typed} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <form ref={form} class="fields" onSubmit={(e) => { e.preventDefault(); if (items && typed.length) void save([...items, ...typed], `Added: ${typed.join(", ")}`).then(() => setText("")); }}>
        <div class="add-line"><Field ariaLabel="Add something you always have" placeholder="Black pepper" value={text} onInput={setText} /><Button type="submit">Add</Button></div>
        {items && (items.length ? <div ref={chips} class="chips">{items.map((i) => <Chip key={i} onRemove={() => void save(items.filter((x) => x !== i), `Removed: ${i}`)} removeLabel={`Remove ${i}`}>{i}</Chip>)}</div> : <p class="muted">Nothing here, so everything a dish needs goes on the list.</p>)}
        <p class="sr-only" role="status">{said}</p>
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
