// Sharing one thing of a project with the team (labs.projects; docs/design/projects.md, "Sharing"): the sheet that shows exactly what
// the team gets before anything is sent, what the team has in the open project, and a shared note to read. Grouping a thing never shares
// it: only the Share button here does (state/projectShareStore.ts).
import * as MINI from "@mini/types/appIds";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Icon, Select } from "@mini/kit";
import { api } from "../../api/client";
import { byId, hasItem, itemKey, pageUrl, type Project } from "../../state/projects";
import { bareId, NOTES_APP, SHARE_DAYS, type ShareBody, type ShareDays, shareKind, shareOf, type TeamShare } from "../../state/projectShare";
import { loadShares, openBody, readNote, readSheet, shareBodies, shareNow, shareProblem, shareSheet, shareTarget, stopSharing, targetsFor, teamShares } from "../../state/projectShareStore";
import { addFound, onlyYou, projects } from "../../state/projectsStore";
import { openUrl } from "../../state/openUrl";
import { appById, toast } from "../../state/store";
import { domainOf, prettySite } from "../../state/sidebarModel";
import { EarlierFold, SectionHead, useOpen } from "./rows";
import { folded, toggleFold } from "../../state/sidebar";

const BROWSER = MINI.browser;
const SHOWN = 8;
const FOR: Record<ShareDays, string> = { 30: "30 days", 90: "3 months", 365: "1 year" };
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

// ---------------------------------------------------------------- what the team has

/** Open what someone shared: a page in the Browser, a note as words to read. */
export async function openShared(s: TeamShare): Promise<void> {
  try {
    const b = await openBody(s);
    if (b.kind === "page") openUrl(b.url, BROWSER); else readSheet.value = s;
  } catch (e) { toast(shareProblem(e), { icon: "warn" }); void loadShares(); }
}

function Row({ p, s, body }: { p: Project; s: TeamShare; body?: ShareBody }) {
  const [busy, setBusy] = useState(false);
  const page = body?.kind === "page" ? body.url : undefined, site = page ? prettySite(domainOf(page)) : "", who = s.mine ? "You" : s.by.split(" ")[0];
  const mineToo = page ? hasItem(p, { appId: BROWSER, id: page, kind: "tab", title: s.title, url: page, addedAt: 0 }) : true;
  return (
    <div class="sb-item pj-kept pj-team-row" data-rest-scope="" data-share={s.id}>
      <button type="button" class="sb-r" title={[s.title, page, `Shared by ${s.mine ? "you" : s.by}, ${day(s.at)}`].filter(Boolean).join("\n")} aria-label={[s.title, site || "a note", `shared by ${s.mine ? "you" : s.by}`].join(", ")} onClick={() => void openShared(s)}>
        {site ? <span class="pj-site" aria-hidden="true">{site[0]?.toUpperCase()}</span> : <Icon name="note" size={14} />}
        <span class="t">{s.title}</span>
        <span class="sb-sub">{who}</span>
      </button>
      <span class="sb-hov">
        {s.mine
          ? <button type="button" class="sb-x" data-rest="hover" disabled={busy} aria-label={`Stop sharing ${s.title}`} title="Stop sharing" onClick={() => { setBusy(true); void stopSharing(s).then((ok) => { if (!ok) setBusy(false); }); }}><Icon name="x" size={12} /></button>
          : page && !mineToo && <button type="button" class="sb-x" data-rest="hover" aria-label={`Keep ${s.title} in my side of ${p.name}`} title="Keep in my project" onClick={() => { if (addFound(p.id, [{ appId: BROWSER, id: `shared:${s.id}`, kind: "tab", title: s.title, url: page, addedAt: Date.now() }])) toast(`Added to ${p.name}.`, { icon: "folder" }); }}><Icon name="plus" size={12} /></button>}
      </span>
    </div>
  );
}

/** What everyone on the team's project can open, whoever shared it. Nothing here is drawn while someone else may be looking. */
export function TeamShelf({ p }: { p: Project }): ComponentChildren {
  const id = `pj:${p.id}:shared`, more = `open:${id}:more`;
  const isOpen = useOpen(id);
  const t = shareTarget.value, s = teamShares.value;
  if (!t || t.project !== bareId(p.team ?? "") || s.state === "off") return null;
  const row = (x: TeamShare) => <Row key={x.id} p={p} s={x} body={shareBodies.value.get(x.id)} />;
  const rest = s.list.slice(SHOWN);
  return (
    <section class="pj-team" aria-label="Shared with the team">
      <SectionHead id={id} title="Shared with the team" count={isOpen || !s.list.length ? undefined : s.list.length} />
      {isOpen && s.list.slice(0, SHOWN).map(row)}
      {isOpen && rest.length > 0 && <EarlierFold label="More" count={rest.length} noun="item" open={folded.value.has(more)} onToggle={() => toggleFold(more)}>{rest.map(row)}</EarlierFold>}
      {isOpen && s.state === "failed" && <p class="pj-hint">Your team can't be reached now. <button type="button" class="pj-link" onClick={() => void loadShares()}>Try again</button></p>}
      {isOpen && s.state === "ready" && !s.list.length && <p class="pj-hint">Nothing yet. Share a page or a note from its menu.</p>}
    </section>
  );
}

// ---------------------------------------------------------------- the Share sheet

function Sheet({ p, item }: { p: Project; item: Project["items"][number] }) {
  const kind = shareKind(item), url = item.kind === "tab" ? pageUrl(item.url) : undefined;
  const targets = targetsFor(p);
  const [to, setTo] = useState(targets[0]?.project ?? "");
  const [days, setDays] = useState<ShareDays>(30);
  const [note, setNote] = useState<{ title: string; text: string } | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const target = targets.find((t) => t.project === to) ?? targets[0];
  const old = p.team ? shareOf(item, teamShares.value.list, shareBodies.value) : undefined;
  const close = () => { shareSheet.value = null; };
  useEffect(() => {
    if (kind !== "note") return;
    let live = true;
    readNote(item.id).then((n) => { if (live) setNote(n); }, (e) => { if (live) setProblem(shareProblem(e)); });
    return () => { live = false; };
  }, [kind, item.id]);
  const body: ShareBody | null = url ? { kind: "page", url } : note ? { kind: "note", text: note.text } : null;
  const title = note?.title.trim() || item.title;
  const go = async () => {
    if (!target || !body || busy) return;
    setBusy(true); setProblem("");
    try { await shareNow(p, { ...item, title }, target, days, body, old); close(); } catch (e) { setProblem(shareProblem(e)); setBusy(false); }
  };
  if (!target) return null;
  return (
    <Dialog class="pj-share-sheet" width={460} title={p.team ? `Share in ${target.name}` : "Share with your team"} onClose={close}
      sub={old ? `Shared since ${day(old.at)}${old.until ? `, until ${day(old.until)}` : ""}.` : kind === "page" ? "The team gets this link. The page itself is not copied." : "The team gets a copy to read. Your note stays yours, and later changes are not sent."}
      footer={<>
        {old && <Button kind="ghost" disabled={busy} onClick={() => { setBusy(true); void stopSharing(old).then((ok) => { if (ok) close(); else setBusy(false); }); }}>Stop sharing</Button>}
        <span class="grow" />
        <Button onClick={close}>{old && kind === "page" ? "Done" : "Cancel"}</Button>
        {!(old && kind === "page") && <Button kind="primary" icon="share" disabled={!body || busy} onClick={() => void go()}>{old ? "Share it as it is now" : "Share"}</Button>}
      </>}>
      <div class="pj-env-form">
        <div class="pj-give">
          <div class="pj-give-h"><Icon name={kind === "page" ? "globe" : "note"} size={15} /><span class="t">{title}</span></div>
          {url && <p class="pj-give-url">{url}</p>}
          {/* biome-ignore lint/a11y/useSemanticElements: words to read, not a set of form fields */}
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
          {note && <pre class="pj-give-text" role="group" tabIndex={0} aria-label="What is shared">{note.text}</pre>}
          {kind === "note" && !note && !problem && <p class="pj-give-url" role="status">Reading your note…</p>}
        </div>
        {!p.team && targets.length > 1 && <Select label="Project" value={target.project} options={targets.map((t) => ({ value: t.project, label: t.name }))} onChange={setTo} />}
        {!(old && kind === "page") && <Select label="Shared for" value={String(days)} options={SHARE_DAYS.map((d) => ({ value: String(d), label: FOR[d] }))} onChange={(v) => setDays(Number(v) as ShareDays)} />}
        <p class="pj-give-who"><Icon name="users" size={13} />{!p.team && targets.length === 1 ? `It goes in ${target.name}. ` : ""}Everyone in {target.workspace || "the workspace"} can open it, and your organization's admins. You can stop at any time.</p>
        {problem && <ErrorNote error={problem} />}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- a shared note

function Read({ s }: { s: TeamShare }) {
  const body = shareBodies.value.get(s.id);
  const [saved, setSaved] = useState(false);
  const close = () => { readSheet.value = null; };
  const text = body?.kind === "note" ? body.text : "";
  const keep = async () => {
    setSaved(true);
    const r = await api.invoke({ action: "notes.create.v1", input: { text } }).catch(() => null);
    if (r?.status === "ok") toast("Saved to your Notes.", { icon: "note" });
    else { setSaved(false); toast("This was not saved to your Notes. Try again.", { icon: "warn" }); }
  };
  return (
    <Dialog class="pj-read-sheet" width={600} title={s.title} sub={`Shared by ${s.mine ? "you" : s.by} on ${day(s.at)}. A copy to read.`} onClose={close}
      footer={<><span class="grow" />{!s.mine && appById.value.get(NOTES_APP)?.enabled && <Button icon="note" disabled={saved} onClick={() => void keep()}>{saved ? "Saved" : "Save to my Notes"}</Button>}<Button kind="primary" onClick={close}>Done</Button></>}>
      {/* biome-ignore lint/a11y/useSemanticElements: words to read, not a set of form fields */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
      <pre class="pj-give-text pj-read" role="group" tabIndex={0} aria-label={s.title}>{text}</pre>
    </Dialog>
  );
}

/** Both sheets, mounted once in FrameOverlays. Neither stays up while someone else may be looking. */
export function ProjectShareMount() {
  const a = shareSheet.value, r = readSheet.value;
  if (!onlyYou.value) return null;
  const p = a && byId(projects.value, a.project);
  return (<>
    {a && p && <Sheet key={itemKey(a.item)} p={p} item={a.item} />}
    {r && teamShares.value.list.some((s) => s.id === r.id) && <Read key={r.id} s={r} />}
  </>);
}
