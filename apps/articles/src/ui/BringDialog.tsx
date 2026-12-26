// "Bring sites from another reader": the file another reader wrote, what is in it, and which of those sites to follow. Nothing is
// followed, and no site is asked anything, before the person presses Follow here.
import { useGiven } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { Button, Checkbox, Dialog, Disclosure, ErrorNote, Icon, TextArea } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { LIST, type ListedSite, listedName, readSiteList, type SiteList, textOfFile, TOO_BIG } from "../core/siteList";
import { LIMITS, type Site } from "../core/types";
import { addressKey, siteOf } from "../core/url";
import { plural } from "./words";

const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes("Files");

/**
 * False while a dialog opens and true once it is there. The kit's Dialog compares what a form holds with what it held as it opened,
 * so what should count as typed from the start is given to it only then: the list that was read, and the text when it opens again.
 */
function useOpened(on = true): boolean {
  const [opened, setOpened] = useState(false);
  useLayoutEffect(() => setOpened(on), [on]);
  return opened;
}

export function BringDialog({ sites, brought, onClose, onFollow }: { sites: readonly Site[]; /** A file chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; onClose: () => void; onFollow: (picked: ListedSite[]) => void }) {
  const [list, setList] = useState<{ list: SiteList; n: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [over, setOver] = useState(false), opened = useOpened(!list);
  const input = useRef<HTMLInputElement>(null), turn = useRef(0);

  const show = (words: string) => {
    const r = readSiteList(words);
    if ("problem" in r) { setProblem(r.problem); setList(null); } else { setProblem(null); setList({ list: r, n: ++turn.current }); }
  };
  const read = async (files: ArrayLike<File> | null | undefined) => {
    const file = files?.[0], n = ++turn.current;
    if (!file) return;
    if (files.length > 1) { setProblem("Choose one file at a time."); return; }
    if (file.size > LIST.bytes) { setProblem(TOO_BIG); setList(null); return; }
    const bytes = await file.arrayBuffer().catch(() => null);
    if (n !== turn.current) return; // another file was chosen meanwhile
    if (!bytes) { setProblem("This file could not be read."); return; }
    show(textOfFile(new Uint8Array(bytes)));
  };
  useGiven(brought, (files) => read(files.map((f) => f.file)));
  // The whole window takes the file while this is open: one let go beside the dialog must never replace the view.
  const pasteBox = useRef<HTMLDivElement>(null);
  const take = useRef(read); take.current = read;
  useEffect(() => {
    const onOver = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; setOver(true); };
    const onLeave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const onDrop = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); setOver(false); void take.current(e.dataTransfer?.files); };
    window.addEventListener("dragover", onOver); window.addEventListener("dragleave", onLeave); window.addEventListener("drop", onDrop);
    return () => { turn.current++; window.removeEventListener("dragover", onOver); window.removeEventListener("dragleave", onLeave); window.removeEventListener("drop", onDrop); };
  }, []);

  if (list) return <Found key={list.n} list={list.list} sites={sites} onClose={onClose} onBack={() => setList(null)} onFollow={onFollow} />;
  return (
    <Dialog title="Bring sites from another reader" width={460} typed={[opened ? text : ""]} onClose={onClose}>
      <div class="bring">
        <p>Your other reader can save the sites you follow as a file. Look for “Export” in its settings, then choose that file here.</p>
        <div class="bring-drop" data-over={over ? "" : undefined}>
          <Button kind="primary" icon="folder" onClick={() => input.current?.click()}>Choose a file</Button>
          <p>{over ? "Let go to see what is in it" : "or drop it here"}</p>
          <p class="bring-small">Its name often ends in .opml or .xml</p>
          <input ref={input} type="file" accept=".opml,.xml,.txt,text/xml,application/xml,text/x-opml" hidden aria-hidden="true" tabIndex={-1}
            onChange={(e) => { const box = e.currentTarget; void read(box.files).finally(() => { box.value = ""; }); }} />
        </div>
        {problem && <div role="alert"><ErrorNote error={problem} /></div>}
        {/* The next key is a paste, so the keyboard goes to the box. */}
        <Disclosure title="Paste its text instead" onToggle={(open) => { if (open) requestAnimationFrame(() => pasteBox.current?.querySelector("textarea")?.focus()); }}>
          <div class="bring-paste" ref={pasteBox}>
            <TextArea ariaLabel="The text of the file" value={text} onInput={setText} rows={4} mono />
            <Button disabled={!text.trim()} onClick={() => show(text)}>Show the sites</Button>
          </div>
        </Disclosure>
      </div>
    </Dialog>
  );
}

function Found({ list, sites, onClose, onBack, onFollow }: { list: SiteList; sites: readonly Site[]; onClose: () => void; onBack: () => void; onFollow: (picked: ListedSite[]) => void }) {
  const { fresh, here } = useMemo(() => {
    const known = new Set(sites.map((s) => addressKey(s.feed)));
    return { fresh: list.sites.filter((s) => !known.has(addressKey(s.feed))), here: list.sites.filter((s) => known.has(addressKey(s.feed))) };
  }, [list]);
  const room = Math.max(0, LIMITS.sites - sites.length), tight = fresh.length > room;
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(fresh.slice(0, room).map((s) => s.feed)));
  const head = useRef<HTMLParagraphElement>(null);
  useEffect(() => { head.current?.focus({ preventScroll: true }); }, []);
  const full = on.size >= room, opened = useOpened();
  const turn = (feed: string, to: boolean) => setOn((was) => { const next = new Set(was); if (to) next.add(feed); else next.delete(feed); return next; });
  const picked = fresh.filter((s) => on.has(s.feed));
  const notes = [
    here.length > 0 && fresh.length > 0 && `You follow ${here.length} of them already.`,
    list.unusable > 0 && `${list.unusable} more ${list.unusable === 1 ? "has no web address, so it is" : "have no web address, so they are"} left out.`,
    list.cut && `The file has more than ${LIST.sites} sites. Only the first ${LIST.sites} are shown.`,
  ].filter(Boolean).join(" ");
  const limit = !tight ? null
    : room === 0 ? `You follow ${LIMITS.sites} sites, which is the most Articles can keep. Unfollow some first.`
    : `Articles can keep ${LIMITS.sites} sites, and there is room for ${room} more. ${room === 1 ? "The first one is" : `The first ${room} are`} ticked. Untick some to choose others.`;
  return (
    <Dialog title="Bring sites from another reader" width={460} typed={fresh.length ? [[...on].sort(), opened] : []} onClose={onClose} footer={<>
      <Button kind="ghost" onClick={onBack}>Choose another file</Button>
      <span class="grow" />
      {fresh.length ? <Button kind="primary" disabled={!picked.length} onClick={() => onFollow(picked)}>{picked.length ? `Follow ${plural(picked.length, "site")}` : "Follow sites"}</Button> : <Button onClick={onClose}>Close</Button>}
    </>}>
      <div class="bring">
        <div>
          <p ref={head} class="bring-found" tabIndex={-1}>{fresh.length ? `${plural(list.sites.length, "site")} in this file` : list.sites.length === 1 ? "You follow the site in this file already" : `You follow all ${list.sites.length} sites in this file already`}</p>
          {notes && <p class="bring-note">{notes}</p>}
          {limit && <p class="bring-note bring-limit"><Icon name="info" size={14} /><span>{limit}</span></p>}
          {fresh.length > 0 && room > 0 && <p class="bring-note">Each site puts its newest post under New if it is from the last two days. Older posts wait under the site.</p>}
        </div>
        {fresh.length > 1 && room > 0 && (
          <div class="bring-all">
            {on.size ? <Button size="sm" kind="ghost" onClick={() => setOn(new Set())}>Untick all</Button>
              : <Button size="sm" kind="ghost" onClick={() => setOn(new Set(fresh.slice(0, room).map((s) => s.feed)))}>{tight ? `Tick the first ${room}` : "Tick all"}</Button>}
          </div>
        )}
        {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
        <ul role="list" class="bring-list" aria-label="Sites in this file">
          {fresh.map((s) => <li key={s.feed}><Checkbox checked={on.has(s.feed)} disabled={full && !on.has(s.feed)} onChange={(to) => turn(s.feed, to)} label={<span dir="auto">{listedName(s)}</span>} sub={<Where site={s} />} /></li>)}
          {here.map((s) => <li key={s.feed} class="bring-here"><Icon name="check" size={14} /><span><span dir="auto">{listedName(s)}</span><span class="bring-sub">You follow this site already</span></span></li>)}
        </ul>
      </div>
    </Dialog>
  );
}
const Where = ({ site }: { site: ListedSite }) => <><span>{siteOf(site.home ?? site.feed)}</span>{site.folder && <span dir="auto"> · {site.folder}</span>}</>;
