// The topics of one site or one saved page: tick the ones it belongs in, or write a new one. Everything is kept with one press.
import { Button, Checkbox, Dialog, Field } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { State, Store } from "../store";
import { changeTopics } from "./keep";
import { added, cleanName, filed, type Kind, nameTaken, NAME, newId, nextHue, type Topic, type Topics, topicsOfPage, topicsOfSite } from "./model";

export interface Filing { kind: Kind; id: string; title: string }
/** "Science, Cooking and Home". */
const listed = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function FileInTopics({ store, state, filing }: { store: Store; state: State; filing: Filing }) {
  const { kind, id, title } = filing, page = kind === "pages" ? state.saved.find((p) => p.id === id) : undefined;
  const [had] = useState<readonly string[]>(() => (kind === "sites" ? topicsOfSite(state.topics, id) : page ? topicsOfPage(state.topics, page, state.sites) : []));
  const [on, setOn] = useState<readonly string[]>(had), [made, setMade] = useState<readonly Topic[]>([]), [name, setName] = useState(""), [busy, setBusy] = useState(false);
  const [told, setTold] = useState(""), box = useRef<HTMLDivElement>(null);
  const all: Topics = { ...state.topics, topics: [...state.topics.topics, ...made] }, good = cleanName(name), taken = !!good && nameTaken(all, good);
  const close = () => store.set({ filing: null });
  const withNew = (): { made: readonly Topic[]; on: readonly string[] } => {
    if (!good || taken) return { made, on };
    const t: Topic = { id: newId(), name: good, hue: nextHue(all.topics) };
    return { made: [...made, t], on: [...on, t.id] };
  };
  const make = () => {
    if (!good || taken) return;
    const w = withNew();
    setMade(w.made); setOn(w.on); setName(""); setTold(`${good} is made and ticked.`);
    // Make turns off with the empty field: the keyboard goes on with the next name.
    box.current?.querySelector("input")?.focus();
  };
  const save = async () => {
    if (taken) return;
    const w = withNew(); // a name that is written is meant, also without a press on Make
    setBusy(true);
    const mine = w.made.filter((t) => w.on.includes(t.id));
    const done = await changeTopics(store, (t) => filed(mine.reduce(added, t), kind, id, w.on), (after) => {
      const names = after.topics.filter((t) => w.on.includes(t.id)).map((t) => t.name);
      return { text: names.length ? `In ${listed(names)}.` : "In no topic now.", sub: title };
    });
    setBusy(false);
    if (done) close();
  };
  const inherits = page && !state.topics.pages[id] && had.length > 0;
  return (
    <Dialog title="Topics" sub={title} width={400} typed={[[...on].sort().join(), name]} onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" disabled={busy || taken} onClick={() => void save()}>Save</Button></>}>
      <div class="topic-file">
        {all.topics.length === 0 && <p class="muted">Put sites and saved pages into topics, and read one topic at a time.</p>}
        {inherits && <p class="muted">This page is here because of its site or its title. What you choose now is for this page alone.</p>}
        {all.topics.length > 0 && <div class="topic-checks">{all.topics.map((t) => (
          <Checkbox key={t.id} checked={on.includes(t.id)} onChange={(v) => setOn(v ? [...on, t.id] : on.filter((x) => x !== t.id))} label={<span class="topic-name" data-hue={t.hue}><i class="topic-dot" aria-hidden="true" /><span dir="auto">{t.name}</span></span>} />
        ))}</div>}
        <div class="topic-new" ref={box}>
          <Field label="New topic" value={name} onInput={(v) => setName(v.slice(0, NAME))} onEnter={make} placeholder="Like Science or Cooking" autoFocus={all.topics.length === 0} error={taken ? "You have a topic with this name." : undefined} />
          <Button disabled={!good || taken} onClick={make}>Make</Button>
        </div>
        <p class="sr-only" role="status">{told}</p>
      </div>
    </Dialog>
  );
}
