// "Send research packet…": pick pages (open tabs and saved bookmarks), say where they go, read exactly what will be sent and what
// was left out, then send one project-scoped Portal snapshot. Nothing is sent before the person presses Send.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, Select } from "@mini/kit";
import { packetShare, PACKET_MAX_ENTRIES, type PacketCandidate } from "../core/share";
import { projectChoices, sendPacket, type ProjectChoice, type Sent } from "../portalShare";
import { mini } from "../mini";
import { bookmarks, tabs } from "../state";
import { copyText, useOcclusion } from "../tabActions";

/** Revisions already sent this session, so "send again" says it is a new version (a snapshot itself never changes). */
const revisions = new Map<string, number>();
const revisionKey = (projectId: string, title: string) => `${projectId}\n${title}`;

type Row = PacketCandidate & { id: string; source: "tab" | "bookmark" };

export function PacketDialog({ excerptOf, onClose }: { excerptOf: (tabId: string) => string | undefined; onClose: () => void }) {
  useOcclusion(true, "packet");
  const account = mini.context?.account;
  const [choices, setChoices] = useState<ProjectChoice[] | null>(null);
  const [project, setProject] = useState("");
  const [title, setTitle] = useState("Research packet");
  const [excerpts, setExcerpts] = useState(true);
  const [picked, setPicked] = useState<string[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [sent, setSent] = useState<Sent | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo<Row[]>(() => [
    ...tabs.value.tabs.map((t) => ({ id: `t:${t.id}`, source: "tab" as const, url: t.url, title: t.title, private: t.private, excerpt: excerptOf(t.id) })),
    ...bookmarks.value.items.map((b) => ({ id: `b:${b.id}`, source: "bookmark" as const, url: b.url, title: b.title, addedAt: b.addedAt })),
  ], [tabs.value, bookmarks.value]);

  useEffect(() => {
    if (!account) { setChoices([]); return; }
    let live = true;
    projectChoices(mini.portal, account).then((c) => { if (live) { setChoices(c); setProject((p) => p || c[0]?.projectId || ""); } }, (e) => { if (live) { setChoices([]); setError((e as Error).message); } });
    return () => { live = false; };
  }, [account]);

  const target = choices?.find((c) => c.projectId === project);
  const chosen = picked.map((id) => rows.find((r) => r.id === id)).filter((r): r is Row => !!r).map((r) => ({ ...r, note: notes[r.id] }));
  const revision = target ? (revisions.get(revisionKey(target.projectId, title.trim())) ?? 0) + 1 : 1;
  const plan = target ? packetShare(chosen, target, { title, excerpts, revision }) : null;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function send() {
    if (!plan || !target || !account) return;
    setBusy(true); setError(null);
    try {
      const s = await sendPacket(mini.portal, account, target.orgId, plan.request);
      revisions.set(revisionKey(target.projectId, title.trim()), revision);
      setSent(s);
    } catch (e) { setError((e as Error).message || "The Portal did not take the packet."); }
    setBusy(false);
  }

  if (sent && target) return (
    <Dialog title="Packet sent" sub={`Everyone who can view “${target.projectName}” can now open it, read-only, from Shared in the Portal.`} width={480} onClose={onClose}
      footer={<><Button onClick={async () => mini.ui.toast((await copyText(sent.url ?? sent.path)) ? "Link copied" : "Couldn't copy the link")}>Copy link</Button><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <div style={{ fontSize: 12 }}>This is revision {revision}. It cannot be edited: change the pages and send again to share a new version. The earlier one stays as it was until you revoke it in the Portal (Shared).</div>
    </Dialog>
  );

  return (
    <Dialog title="Send research packet" sub="A reading list for a Portal project: links, with your notes." width={560} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!plan || busy} onClick={() => void send()}>{busy ? "Sending…" : revision > 1 ? `Send as new version (v${revision})` : "Send"}</Button></>}>
      {!account && <div role="status" style={{ fontSize: 12 }}>Sign in to a Portal account (Portal app) to send a packet.</div>}
      {account && choices && !choices.length && !error && <div role="status" style={{ fontSize: 12 }}>You are not in any Portal project yet.</div>}
      {choices && choices.length > 0 && (
        <Select label="Project" value={project} options={choices.map((c) => ({ value: c.projectId, label: `${c.projectName} · ${c.orgName} / ${c.workspaceName}` }))} onChange={setProject} />
      )}
      <Field label="Title" value={title} onInput={setTitle} />
      <Checkbox checked={excerpts} onChange={setExcerpts} label="Save a short excerpt from each page" sub="Off: links and your notes only. The pages themselves are never copied." />
      <div role="group" aria-label="Pages to include" style={{ maxHeight: 220, overflow: "auto", margin: "8px 0" }}>
        {rows.filter((r) => r.url).map((r) => (
          <div key={r.id} style={{ padding: "3px 0" }}>
            <Checkbox checked={picked.includes(r.id)} onChange={() => toggle(r.id)} label={`${r.title || r.url}`} sub={`${r.source === "tab" ? (r.private ? "Private tab" : "Open tab") : "Bookmark"} · ${r.url}`} />
            {picked.includes(r.id) && <Field ariaLabel={`Note for ${r.title || r.url}`} value={notes[r.id] ?? ""} onInput={(v) => setNotes((n) => ({ ...n, [r.id]: v }))} placeholder="Why it matters (optional)" />}
          </div>
        ))}
      </div>
      {picked.length > PACKET_MAX_ENTRIES && <div role="status" style={{ fontSize: 12 }}>Only the first {PACKET_MAX_ENTRIES} pages go in a packet.</div>}
      {plan ? (
        <div role="region" aria-label="What will be sent" style={{ fontSize: 12, lineHeight: 1.45 }}>
          {plan.confirm.map((l, i) => <div key={i} style={{ paddingTop: 2 }}>{l}</div>)}
        </div>
      ) : picked.length > 0 && target ? <div role="status" style={{ fontSize: 12 }}>Nothing is left to send: every page you picked was left out (private, not a web page, or it looks like it carries a secret).</div> : null}
      {error && <div role="alert" style={{ fontSize: 12, color: "var(--danger-ink)", marginTop: 6 }}>{error}</div>}
    </Dialog>
  );
}
