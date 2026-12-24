// Bring your things: files, folders and ZIPs from other apps, all in one place. Mini says what each one is and which app here takes
// it; one press opens that app's own import window with the file in it, and the person says yes there. This page adds nothing, sends
// nothing and never shows what is in a password file. The list is state/bringList.ts, telling files apart is @mini/bring/look.
import { BringFiles } from "@mini/bring/drop";
import type { Taker } from "@mini/bring/kinds";
import { Button, Disclosure, Icon, type IconName, LinkButton, PageHead, ProgressLine } from "@mini/kit";
import { APPS } from "@mini/bring/kinds";
import { useEffect, useRef } from "preact/hooks";
import { bring, bringing, type Brought, clearBrought, dropBrought, looking, nameOf, onPage, openIn, placeOf } from "../../state/bringList";
import type { PageProps } from "../common/shell";
import { AppIcon, Body, Page } from "../common/ui";
import { RowMenu, type RowMenuItem } from "../settings/SettingsUi";
import "./bring.css";

/** How to get a file out of the tools people come from. Written from memory of each tool's menus. */
const HOW: readonly (readonly [string, string])[] = [
  ["Google", "Search the web for Google Takeout, choose only what you want (Keep, Tasks, Calendar, Contacts), and bring the ZIP file it gives you."],
  ["Notion", "In Settings, choose Export all workspace content, as Markdown & CSV."],
  ["Obsidian", "Choose the vault’s folder here."],
  ["Evernote", "Right-click a notebook, choose Export, as ENEX."],
  ["Trello", "In the board’s menu, choose Print, export and share, then Export as JSON."],
  ["Passwords", "In your browser or password manager, export the passwords as CSV."],
  ["Bookmarks", "In your browser’s bookmark manager, choose Export bookmarks."],
  ["Contacts", "In your phone’s or computer’s contacts, export them as vCard (.vcf)."],
  ["Your bank", "On its website, download the statement as CSV."],
];

export function BringPage(props: PageProps) {
  const { things, left } = bringing.value, busy = looking.value;
  const folder = useRef<HTMLInputElement>(null), found = useRef<HTMLHeadingElement>(null);
  useEffect(() => { onPage.value = true; return () => { onPage.value = false; }; }, []);
  // The list comes in below the button that was pressed. The keyboard goes to it, and so does a screen reader.
  const was = useRef(busy);
  useEffect(() => {
    if (was.current !== null && busy === null && things.length) found.current?.focus({ preventScroll: true });
    was.current = busy;
  }, [busy]);

  return (
    <Page><Body max={760}>
      <PageHead icon="download" title="Bring your things" sub="Choose files you saved from other apps. Mini says what each one is and which app here takes it. Nothing is added until you say so there." />
      <BringFiles label="Files from other apps" multiple fileNames={[]} buttonLabel={things.length ? "Choose more files" : "Choose files"} onFiles={(f) => void bring(f)}
        hint={<>
          Notes, tasks, calendars, contacts, passwords, bookmarks, bank files and more. ZIP files can stay as they are.{" "}
          <LinkButton size="inline" onClick={() => folder.current?.click()}>Choose a folder</LinkButton>
          <input ref={folder} type="file" hidden tabIndex={-1} aria-hidden="true" {...{ webkitdirectory: true }} data-bring-folder
            onChange={(e) => { const el = e.currentTarget, files = Array.from(el.files ?? [], (file) => ({ file, path: file.webkitRelativePath || file.name })); el.value = ""; void bring(files); }} />
        </>} />
      {busy !== null && <div class="bt-wait" role="status"><ProgressLine label="Looking at your files" color="var(--sys-accent)" /><span class="muted">{busy ? `Looking at your files… ${busy.toLocaleString()} so far` : "Looking at your files…"}</span></div>}
      {things.length > 0 && (
        <section aria-labelledby="bt-found">
          <div class="bt-head">
            <h2 id="bt-found" ref={found} tabIndex={-1}>{things.length === 1 ? "1 thing found" : `${things.length} things found`}</h2>
            <Button size="sm" kind="ghost" onClick={clearBrought}>Clear the list</Button>
          </div>
          <ul class="bt-list">{things.map((t) => <ThingRow key={t.id} t={t} navigate={props.navigate} />)}</ul>
        </section>
      )}
      {left.length > 0 && (
        <Disclosure title={left.length === 1 ? "1 could not be read" : `${left.length.toLocaleString()} could not be read`} defaultOpen={!things.length}>
          <ul class="bt-left">{left.slice(0, 100).map((l, i) => <li key={`${i}:${l.name}`}><span>{l.name}</span> <span class="muted">{l.why}</span></li>)}</ul>
        </Disclosure>
      )}
      {!things.length && busy === null && (
        <Disclosure title="How to get your things out of another app">
          <dl class="bt-how">{HOW.map(([tool, how]) => <div key={tool}><dt>{tool}</dt><dd>{how}</dd></div>)}</dl>
        </Disclosure>
      )}
    </Body></Page>
  );
}

const either = (names: string[]): string => (names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`);

function ThingRow({ t, navigate }: { t: Brought; navigate: PageProps["navigate"] }) {
  // An app that is here goes before a better one that is not, when Mini is not sure anyway.
  const [first] = t.kind.sure ? t.kind.to : [...t.kind.to].sort((a, b) => Number(placeOf(a) !== "here") - Number(placeOf(b) !== "here"));
  const to = t.state === "new" ? first : t.at ?? first, place = to && placeOf(to), name = to ? nameOf(to) : "";
  const press = (taker: Taker): void => {
    const where = placeOf(taker);
    if (where === "here") void openIn(t.id, taker);
    else if (taker !== "restore") navigate("library", where === "off" ? { appId: APPS[taker] } : { tab: "apps", show: APPS[taker] });
  };
  const others = t.kind.to.filter((x) => x !== to);
  const menu: RowMenuItem[] = [
    ...others.map((x) => ({ text: placeOf(x) === "here" ? `Open in ${nameOf(x)}` : `Find ${nameOf(x)} in the Library`, icon: placeOf(x) === "here" ? "right" : "grid", run: () => press(x) })),
    { text: "Take off the list", icon: "x", run: () => dropBrought(t.id) },
  ];
  const where = !to ? "" : t.state === "opened" ? `Opened in ${name}. Finish it there.`
    : place === "missing" ? `Goes to ${name}, which is not installed.` : place === "off" ? `Goes to ${name}, which is turned off.`
    : !t.kind.sure ? `Mini is not sure what this is. It may be for ${either(t.kind.to.map(nameOf))}.` : `Goes to ${name}.`;
  const what = `${t.kind.what}${t.kind.amount ? `, ${t.kind.amount}` : ""}`;
  return (
    <li class="bt-thing" data-state={t.state}>
      <span class="bt-ic" aria-hidden="true">{to && to !== "restore" && place !== "missing" ? <AppIcon appId={APPS[to]} name={name} size={28} /> : <Icon name={(to === "restore" ? "gear" : to ? "grid" : "info") as IconName} size={18} />}</span>
      <div class="bt-tx">
        <span class="bt-what">{what}</span>
        <span class="bt-from" title={t.from}>{t.from}</span>
        {where && <span class="bt-where">{t.state === "opened" && <Icon name="check" size={13} />}<span>{where}</span></span>}
        {t.kind.note && t.state !== "opened" && <span class={`bt-note${t.kind.secret ? " warn" : ""}`}>{t.kind.secret && <Icon name="lock" size={13} />}<span>{t.kind.note}</span></span>}
        {t.state === "failed" && <span class="bt-note bad" role="alert">{t.said || `${name} could not take it. Try again.`}</span>}
      </div>
      <div class="bt-act">
        {to && <Button size="sm" disabled={t.state === "opening"} label={`${place === "here" ? `Open in ${name}` : `Find ${name} in the Library`}: ${what}`} onClick={() => press(to)}>
          {t.state === "opening" ? "Opening…" : place !== "here" ? "Open Library" : t.state === "opened" ? "Open again" : `Open in ${name}`}</Button>}
        <RowMenu label={`More for ${what}`} items={menu} />
      </div>
    </li>
  );
}
