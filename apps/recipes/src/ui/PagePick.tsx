// Which page, under "A page you watch changes" (../pageChange.ts): one of those the person watches in the Browser, or any.
import { Select } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { WatchRef, WatchedPage } from "../pageChange";
import { watchedPages } from "./pageWatches";

const ANY = "";

export function PagePick({ value, onChange }: { value: WatchRef | undefined; onChange: (w: WatchRef | undefined) => void }) {
  const [pages, setPages] = useState<WatchedPage[] | null | "asking">("asking");
  useEffect(() => {
    let live = true;
    void watchedPages().then((p) => { if (live) setPages(p); });
    return () => { live = false; };
  }, []);
  const list = Array.isArray(pages) ? pages : [];
  const chosen = value && list.find((p) => p.id === value.id);
  const gone = value && !chosen;
  const options = [
    { value: ANY, label: "Any page you watch" },
    // The one it was saved with stays chosen, also when the Browser no longer watches it.
    ...(gone ? [{ value: value.id, label: Array.isArray(pages) ? `${value.title} (not watched now)` : value.title }] : []),
    ...list.map((p) => ({ value: p.id, label: p.title })),
  ];
  return (
    <>
      <Select<string> label="Which page" value={value?.id ?? ANY} options={options}
        onChange={(id) => { const p = list.find((x) => x.id === id); if (id === ANY) onChange(undefined); else if (p) onChange({ id: p.id, title: p.title }); }} />
      {Array.isArray(pages) && (gone
        ? <div class="rc-sub">Browser no longer watches this page, so nothing starts it. Choose another one.</div>
        : !list.length && <div class="rc-sub">You don’t watch a page yet. Open one in Browser and choose Watch this page in its More menu.</div>)}
      {chosen?.looksFor && <div class="rc-sub">{chosen.looksFor}{chosen.once ? " Browser stops watching after that, so this runs once." : ""}</div>}
    </>
  );
}
