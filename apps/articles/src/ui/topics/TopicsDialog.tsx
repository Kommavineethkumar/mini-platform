// All topics in one place: make, rename, join and remove them, and choose at once everything that is in one.
import { Button, Checkbox, Dialog, Field, Icon, MenuItem, MenuSep, Select } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import type { SavedPage, Site } from "../../core/types";
import { wordProblem } from "../../core/wordMatch";
import { has, LONG } from "../Filter";
import { MoreMenu } from "../Menu";
import type { State, Store } from "../store";
import { hostOf, mine, plural } from "../words";
import { changeTopics } from "./keep";
import { added, edited, filed, joined, type Kind, newId, only, removed, type Topic, type Topics, topicsOfPage, topicsOfSite, worded, WORDS } from "./model";
import { TopicForm } from "./TopicForm";

type At = { do: "list" } | { do: "new" } | { do: "edit" | "fill" | "join"; id: string };
const inIt = (state: State, id: string): string => {
  const l = only(state.topics, id, { sites: state.sites, news: [], saved: mine(state.saved) }), words = state.topics.topics.find((t) => t.id === id)?.words?.length;
  return [l.sites.length ? plural(l.sites.length, "site") : "", l.saved.length ? plural(l.saved.length, "saved page") : "", words ? plural(words, "word") : ""].filter(Boolean).join(", ") || "Nothing in it yet";
};

/** `fill`: the topic whose things are chosen first. */
export function TopicsDialog({ store, state, fill, onClose }: { store: Store; state: State; fill?: string | undefined; onClose: () => void }) {
  const [at, setAt] = useState<At>(fill ? { do: "fill", id: fill } : { do: "list" });
  // Back in the list, the keyboard is on the topic it came from, not on the first one again.
  const from = useRef<string>();
  if ("id" in at) from.current = `.db [data-topic="${CSS.escape(at.id)}"] .topic-open`; else if (at.do === "new") from.current = ".df button";
  const { topics } = state, toList = () => (fill ? onClose() : setAt({ do: "list" }));
  const topic = "id" in at ? topics.topics.find((t) => t.id === at.id) : undefined;
  if (at.do === "new" || (at.do === "edit" && topic)) return (
    <TopicForm key={at.do} topics={topics} {...(topic ? { topic } : {})} onClose={toList} onSave={(name, hue) => {
      if (topic) { void changeTopics(store, (t) => edited(t, topic.id, { name, hue }), () => ({ text: `Changed ${name}.` })).then((ok) => { if (ok) toList(); }); return; }
      const id = newId();
      // What a new topic is for comes next.
      void changeTopics(store, (t) => added(t, { id, name, hue }), () => ({ text: `Made ${name}.` })).then((ok) => { if (ok) setAt({ do: "fill", id }); });
    }} />
  );
  if (at.do === "fill" && topic) return <Fill key={topic.id} store={store} state={state} topic={topic} onClose={toList} />;
  if (at.do === "join" && topic) return <Join key={topic.id} store={store} state={state} topic={topic} onClose={toList} />;
  const remove = (t: Topic) => void changeTopics(store, (x) => removed(x, t.id), () => ({ text: `Removed the topic ${t.name}.`, sub: "Its sites and saved pages are still here." }));
  return (
    <Dialog title="Topics" sub="Read one part of what you follow at a time." width={460} onClose={onClose} {...(from.current ? { first: from.current } : {})}
      footer={<><Button icon="plus" onClick={() => setAt({ do: "new" })}>New topic</Button><Button kind="primary" onClick={onClose}>Done</Button></>}>
      {topics.topics.length ? (
        // biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari
        <ul role="list" class="topic-list">{topics.topics.map((t) => (
          <li key={t.id} data-hue={t.hue} data-topic={t.id}>
            <button type="button" class="topic-open" onClick={() => setAt({ do: "fill", id: t.id })}>
              <i class="topic-dot" aria-hidden="true" /><span class="topic-words"><b dir="auto">{t.name}</b><span class="muted">{inIt(state, t.id)}</span></span>
            </button>
            <MoreMenu label={`More for ${t.name}`}>{(close) => <>
              <MenuItem icon="check" onClick={() => { close(); setAt({ do: "fill", id: t.id }); }}>Choose what is in it</MenuItem>
              <MenuItem icon="edit" onClick={() => { close(); setAt({ do: "edit", id: t.id }); }}>Change name and colour</MenuItem>
              {topics.topics.length > 1 && <MenuItem icon="layers" onClick={() => { close(); setAt({ do: "join", id: t.id }); }}>Join with another topic</MenuItem>}
              <MenuSep />
              <MenuItem icon="trash" onClick={() => { close(); remove(t); }}>Remove topic</MenuItem>
            </>}</MoreMenu>
          </li>
        ))}</ul>
      ) : <p class="topic-none">No topics yet. Make one, like Science or Cooking, and choose the sites and saved pages that belong in it.</p>}
    </Dialog>
  );
}

function Join({ store, state, topic, onClose }: { store: Store; state: State; topic: Topic; onClose: () => void }) {
  const others = state.topics.topics.filter((t) => t.id !== topic.id), [into, setInto] = useState(others[0]?.id ?? ""), name = others.find((t) => t.id === into)?.name ?? "";
  const join = async () => { if (await changeTopics(store, (t) => joined(t, topic.id, into), () => ({ text: `${topic.name} is part of ${name} now.` }))) onClose(); };
  return (
    <Dialog title={`Join ${topic.name} with another topic`} width={400} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!into} onClick={() => void join()}>Join topics</Button></>}>
      <div class="topic-form">
        <Select label="Put everything into" value={into} options={others.map((t) => ({ value: t.id, label: t.name }))} onChange={setInto} />
        <p class="muted">{`${inIt(state, topic.id)}. Then only ${name} is left.`}</p>
      </div>
    </Dialog>
  );
}

/** More rows than this are found with the words over them. */
const ROWS = 150;
function Fill({ store, state, topic, onClose }: { store: Store; state: State; topic: Topic; onClose: () => void }) {
  const [query, setQuery] = useState(""), [busy, setBusy] = useState(false);
  const sites = useMemo(() => [...state.sites].sort((a, b) => a.title.localeCompare(b.title)), [state.sites]), pages = useMemo(() => mine(state.saved), [state.saved]);
  const was = useMemo(() => {
    const of = (kind: Kind, id: string) => `${kind} ${id}`;
    return new Set([...sites.filter((s) => topicsOfSite(state.topics, s.id).includes(topic.id)).map((s) => of("sites", s.id)), ...pages.filter((p) => topicsOfPage(state.topics, p, state.sites).includes(topic.id)).map((p) => of("pages", p.id))]);
  }, []);
  const [on, setOn] = useState<ReadonlySet<string>>(was), [written, setWritten] = useState((topic.words ?? []).join(", "));
  const words = written.split(/[,\n]/).map((w) => w.trim()).filter(Boolean), wrong = words.map((w) => { const p = wordProblem(w); return p && `“${w}”: ${p}`; }).find(Boolean) ?? (words.length > WORDS ? `There is room for ${WORDS} words.` : undefined);
  const put = (keys: readonly string[], v: boolean) => { const next = new Set(on); for (const k of keys) if (v) next.add(k); else next.delete(k); setOn(next); };
  const save = async () => {
    if (wrong) return;
    setBusy(true);
    const turned = (kind: Kind, id: string) => on.has(`${kind} ${id}`) !== was.has(`${kind} ${id}`);
    const change = (t: Topics): Topics => {
      let next = t;
      const one = (kind: Kind, id: string, now: readonly string[]) => { next = filed(next, kind, id, on.has(`${kind} ${id}`) ? [...now, topic.id] : now.filter((x) => x !== topic.id)); };
      // Pages first, while the topics they have from their sites are as they were seen.
      for (const p of pages) if (turned("pages", p.id)) one("pages", p.id, topicsOfPage(t, p, state.sites));
      for (const s of sites) if (turned("sites", s.id)) one("sites", s.id, topicsOfSite(t, s.id));
      return worded(next, topic.id, words);
    };
    const n = [...sites.map((s) => turned("sites", s.id)), ...pages.map((p) => turned("pages", p.id))].filter(Boolean).length;
    const done = await changeTopics(store, change, () => ({ text: `Changed ${topic.name}.`, ...(n ? { sub: `${plural(n, "thing")} put in or taken out.` } : {}) }));
    setBusy(false);
    if (done) onClose();
  };
  const list = <T extends Site | SavedPage>(kind: Kind, title: string, all: readonly T[], where: (x: T) => string) => {
    const found = query.trim() ? all.filter((x) => has(query, x.title, where(x))) : all, keys = found.map((x) => `${kind} ${x.id}`), full = keys.length > 0 && keys.every((k) => on.has(k));
    return found.length > 0 && (
      <fieldset class="topic-group">
        <legend class="sr-only">{title}</legend>
        <div class="topic-group-head"><span class="lbl" aria-hidden="true">{title}</span>{keys.length > 1 && <Button kind="ghost" size="sm" onClick={() => put(keys, !full)}>{full ? "Choose none" : query.trim() ? `Choose all ${keys.length} found` : `Choose all ${keys.length}`}</Button>}</div>
        {found.slice(0, ROWS).map((x) => <Checkbox key={x.id} checked={on.has(`${kind} ${x.id}`)} onChange={(v) => put([`${kind} ${x.id}`], v)} label={<span dir="auto">{x.title}</span>} sub={where(x)} />)}
        {found.length > ROWS && <p class="muted">{`${plural(found.length - ROWS, "more")} not shown. Search to find them.`}</p>}
      </fieldset>
    );
  };
  const groups = [list("sites", "Sites", sites, (s) => hostOf(s.home)), list("pages", "Saved pages", pages, (p) => p.site)];
  return (
    <Dialog title={`What is in ${topic.name}`} width={480} typed={[[...on].sort().join(), written]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !!wrong} onClick={() => void save()}>Save</Button></>}>
      <div class="topic-fill">
        <Field label="Words in titles" value={written} onInput={setWritten} placeholder="Like octopus, tide pool" hint="Posts and saved pages with one of these words come here by themselves, from any site." error={wrong} />
        {sites.length + pages.length > LONG && <Field value={query} onInput={setQuery} placeholder="Search sites and saved pages" ariaLabel="Search sites and saved pages" icon="search" type="search" />}
        {pages.length > 0 && sites.length > 0 && <p class="muted">A saved page goes with its site and its title, unless you choose for the page itself.</p>}
        {groups}
        {!groups.some(Boolean) && <p class="topic-none" role="status">{query.trim() ? "Nothing matches these words." : "Follow a site or save a page first, then put it in here."}</p>}
      </div>
    </Dialog>
  );
}

/** A list with nothing of this topic in it. */
export function TopicEmpty({ topic, what, onFill }: { topic: Topic; what: "sites" | "saved pages"; onFill: () => void }) {
  return (
    <div class="end blank" data-hue={topic.hue}>
      <span class="topic-mark" aria-hidden="true"><Icon name={what === "sites" ? "globe" : "bookmark"} size={22} /></span>
      <h2 class="end-title">{`No ${what} in ${topic.name} yet`}</h2>
      <p class="end-sub">{what === "sites" ? "Put the sites that belong in it here, and their new posts show under this topic." : "Pages from the sites of this topic come here when you save them. You can also choose pages yourself."}</p>
      <Button kind="primary" onClick={onFill}>Choose what is in it</Button>
    </div>
  );
}
