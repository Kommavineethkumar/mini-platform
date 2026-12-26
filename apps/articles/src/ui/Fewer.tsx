// "Fewer like this": the post itself says what there can be less of, and one press leaves it out. Nothing is chosen for the person.
import { Button, Dialog, Segmented } from "@mini/kit";
import { useState } from "preact/hooks";
import type { Post } from "../core/types";
import { needleOf } from "../core/wordMatch";
import { offeredBy } from "./offered";
import type { State, Store } from "./store";
import { listed } from "./wordWords";

export function Fewer({ store, state, post }: { store: Store; state: State; post: Post }) {
  const site = state.sites.find((s) => s.id === post.siteId);
  const [where, setWhere] = useState<"site" | "all">("site");
  if (!site) return null;
  const close = () => store.set({ fewer: null });
  // Not what is left out already, nor what is watched for: that comes whatever else is said.
  const taken = new Set(state.words.filter((w) => w.kind === "watched" || (w.kind === "left" && (w.siteId === undefined || (where === "site" && w.siteId === site.id)))).map((w) => needleOf(w.text).key));
  const { kind, labels, words } = offeredBy(post, taken);
  const pick = (text: string) => { close(); void store.addWord({ kind: "left", text, ...(where === "site" ? { siteId: site.id } : {}) }); };
  const group = (title: string, list: string[]) => list.length > 0 && (
    <section class="fewer-group">
      <h3>{title}</h3>
      <div>{list.map((w) => <Button key={w} class="fewer-pick" onClick={() => pick(w)}><span class="ell" dir="auto">{w}</span></Button>)}</div>
    </section>
  );
  const none = !kind && !labels.length && !words.length;
  return (
    <Dialog title="Fewer like this" width={440} onClose={close} footer={<><Button kind="ghost" onClick={() => { close(); store.go({ at: "words", ...(where === "site" ? { siteId: site.id } : {}) }); }}>Write a word yourself</Button><Button onClick={close}>Cancel</Button></>}>
      <div class="fewer">
        <p>{none ? "This post has no words to pick from. You can write one yourself." : "Press what you want less of. New posts that mention it wait under their site, and do not come under New."}</p>
        {!!post.watched?.length && <p class="muted">{`You watch for ${listed(post.watched)}. Posts that mention ${post.watched.length > 1 ? "those" : "it"} still come.`}</p>}
        {!none && <div class="fewer-where"><span>Posts from</span><Segmented kind="choice" label="Posts from" value={where} onChange={setWhere} items={[{ value: "site", label: "This site" }, { value: "all", label: "All sites" }]} /></div>}
        {group("What it is", kind ? [kind] : [])}
        {group("What the site says it is about", labels)}
        {group("Words of its title", words)}
      </div>
    </Dialog>
  );
}
