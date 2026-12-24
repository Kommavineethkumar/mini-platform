// Linked external reviews for one project (Prompt 39, CR P39-1): the provider scopes it reads from, and the pull requests
// or issues brought in as review tasks. Project managers connect and disconnect a scope; anyone who can add tasks links an
// item, which makes a review task for the chosen teammate. A project manager, or whoever linked an item, can unlink it: the
// link and its mirror go and the review task stays as an ordinary task. The portal makes a signing secret on connect and returns it on
// that answer only: this view shows it once, in a dialog with a copy button, and keeps it nowhere after Done.
import { useState } from "preact/hooks";
import { Button, Dialog, Field, KV, Pill, Section, Select } from "@mini/kit";
import * as api from "../portal";
import { toPortalError } from "../host";
import { Async, CopyButton, EmptyState, Note, confirmDialog, toast, useBusy, useResource } from "../kitx";
import {
  SOURCE_STATUS, externalReviewWords, itemNumber, linkRefusal, linkableSources, mayUnlink, scopeError, type LinkedReview, type ReviewItemKind,
  type ReviewSource,
} from "../externalReview";
import type { ScopeMember } from "../types";
import { Rows } from "../moves";

const meta = { fontSize: "var(--fs-meta)" } as const;
const stack = { display: "flex", flexDirection: "column", gap: "var(--sp-3)" } as const;

export function ExternalReviews({ projectId, projectName, manages }: { projectId: string; projectName: string; manages: boolean }) {
  const res = useResource(() => api.externalReviews(projectId), [projectId], false, ["tasks"]);
  const missing = res.error && api.isMissingRoute(res.error);
  if (missing) return <Note icon="info">This portal does not link external reviews yet. Ask your operator to update it.</Note>;
  const reload = async () => { try { await res.reload(); } catch { /* the view shows its own error */ } };
  return (
    <Async res={res} rows={3}>
      {(d) => (
        <div style={stack}>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Bring a pull request or issue in as a review task. Mini reads it from the local review simulator and never writes back.</div>
          <Sources projectId={projectId} projectName={projectName} sources={d.sources} manages={manages} onChanged={reload} />
          <Links projectId={projectId} projectName={projectName} sources={d.sources} links={d.links} manages={manages} onChanged={reload} />
        </div>
      )}
    </Async>
  );
}

// ---------------------------------------------------------------- sources

function Sources({ projectId, projectName, sources, manages, onChanged }: { projectId: string; projectName: string; sources: ReviewSource[]; manages: boolean; onChanged: () => Promise<void> }) {
  const [scope, setScope] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState("");
  const [made, setMade] = useState<{ scope: string; secret: string } | null>(null);
  const [busy, wrap] = useBusy();
  const invalid = scopeError(scope);

  const connect = async () => {
    setShown(true);
    setError("");
    if (busy || invalid) return;
    await wrap(async () => {
      try {
        const r = await api.connectReviewSource(projectId, scope);
        toast(r.created ? `Connected ${r.source.scope}` : r.secret ? `Connected ${r.source.scope} again` : `${r.source.scope} is already connected`);
        if (r.secret) setMade({ scope: r.source.scope, secret: r.secret });
        setScope("");
        setShown(false);
        await onChanged();
      } catch (e) { setError(toPortalError(e).message || "Could not connect. Try again."); }
    });
  };
  const disconnect = async (s: ReviewSource) => {
    if (!(await confirmDialog({ title: `Disconnect ${s.scope}?`, body: "Its review tasks and what Mini last read stay. Mini stops reading it and refuses its updates.", confirmLabel: "Disconnect" }))) return;
    await wrap(async () => {
      try {
        await api.disconnectReviewSource(s.id);
        toast(`Disconnected ${s.scope}`);
        await onChanged();
      } catch (e) { toast(toPortalError(e).message || "Could not disconnect. Try again.", "error"); }
    });
  };

  return (
    <Section title="Sources" sub={sources.length ? `${sources.length}` : undefined}>
      {sources.length === 0
        ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{manages ? "Connect a repository or project to link its items." : "No sources yet. A project manager connects them."}</div>
        : (
          <Rows keys={sources.map((s) => s.id)} class="portal-list" aria-label={`Review sources for ${projectName}`}>
            {sources.map((s) => (
              <li key={s.id} class="portal-row">
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span class="ell" style={{ display: "block" }}>{s.scope}</span>
                  <span class="muted" style={{ display: "block", ...meta }}>{s.provider}{s.status !== "disconnected" ? " · Signing secret set" : ""}</span>
                </span>
                <Pill kind={SOURCE_STATUS[s.status]?.tone ?? "neutral"}>{SOURCE_STATUS[s.status]?.label ?? s.status}</Pill>
                {manages && s.status !== "disconnected" && <Button size="sm" disabled={busy} label={`Disconnect ${s.scope}`} onClick={() => void disconnect(s)}>Disconnect</Button>}
              </li>
            ))}
          </Rows>
        )}
      {manages && (
        <div style={{ display: "flex", alignItems: "flex-end", gap: "var(--sp-2)" }}>
          <div style={{ flex: 1 }}>
            <Field label="Repository or project" value={scope} placeholder="acme/widgets" mono disabled={busy} onInput={setScope} onEnter={() => void connect()}
              error={shown && invalid ? invalid : undefined} hint="Connecting makes a signing secret, shown once for you to copy." />
          </div>
          <Button kind="primary" disabled={busy} onClick={() => void connect()}>Connect</Button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {made && (
        <Dialog title="Save the signing secret" sub="It is shown once. Use it to sign the review events you send for this repository or project." width={480} onClose={() => setMade(null)}
          footer={<><CopyButton text={made.secret} label="Copy secret" /><Button kind="primary" onClick={() => setMade(null)}>Done</Button></>}>
          <KV keyWidth={80} rows={[["Source", <span class="mono ell">{made.scope}</span>], ["Secret", <span class="mono" style={{ overflowWrap: "anywhere" }}>{made.secret}</span>]]} />
        </Dialog>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- linked items

/** "pull request #42", for sentences. */
const itemName = (l: LinkedReview) => `${l.item.kind === "issue" ? "issue" : "pull request"} #${l.item.number}`;

const KINDS: { value: ReviewItemKind; label: string }[] = [{ value: "pull_request", label: "Pull request" }, { value: "issue", label: "Issue" }];

function Links({ projectId, projectName, sources, links, manages, onChanged }: { projectId: string; projectName: string; sources: ReviewSource[]; links: LinkedReview[]; manages: boolean; onChanged: () => Promise<void> }) {
  const usable = linkableSources(sources);
  const [linking, setLinking] = useState(false);
  const [busy, wrap] = useBusy();
  const unlink = async (l: LinkedReview) => {
    const what = itemName(l);
    if (!(await confirmDialog({
      title: `Unlink ${what}?`,
      body: "The review task stays with its reviewer, notes and comments. Mini stops showing what it read from the provider and ignores later updates. You can link the item again later.",
      confirmLabel: "Unlink",
    }))) return;
    await wrap(async () => {
      try {
        await api.unlinkExternalReview(l.id);
        toast(`Unlinked ${what}. The review task stays.`);
        await onChanged();
      } catch (e) { toast(toPortalError(e).message || "Could not unlink. Try again.", "error"); }
    });
  };
  return (
    <Section title="Linked items" sub={links.length ? `${links.length}` : undefined}
      right={usable.length > 0 && !linking ? <Button size="sm" icon="plus" onClick={() => setLinking(true)}>Link an item</Button> : undefined}>
      {linking && <LinkForm projectId={projectId} sources={usable} onCancel={() => setLinking(false)} onLinked={async () => { setLinking(false); await onChanged(); }} />}
      {links.length === 0
        ? <EmptyState icon="link" title="No linked items yet" sub={usable.length ? "Link a pull request or issue to make a review task." : "Connect a source first."} />
        : (
          <Rows keys={links.map((l) => l.id)} class="portal-list" aria-label={`Linked items in ${projectName}`}>
            {links.map((l) => {
              const w = externalReviewWords(l, Date.now());
              return (
                <li key={l.id} class="portal-row">
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span class="ell" style={{ display: "block" }}>{l.item.title}</span>
                    <span class="muted ell" style={{ display: "block", ...meta }}>{w.label} · {w.upstream}</span>
                    <span class="muted" style={{ display: "block", ...meta }}>{w.status}</span>
                  </span>
                  {w.href && <a href={w.href} target="_blank" rel="noopener noreferrer" style={meta}>{w.open}</a>}
                  {mayUnlink(l, manages) && <Button size="sm" disabled={busy} label={`Unlink ${itemName(l)}`} onClick={() => void unlink(l)}>Unlink</Button>}
                </li>
              );
            })}
          </Rows>
        )}
    </Section>
  );
}

function LinkForm({ projectId, sources, onCancel, onLinked }: { projectId: string; sources: ReviewSource[]; onCancel: () => void; onLinked: () => Promise<void> }) {
  const people = useResource(() => api.scopeMembers("project", projectId), [projectId]);
  const [sourceId, setSourceId] = useState(sources[0]?.id ?? "");
  const [kind, setKind] = useState<ReviewItemKind>("pull_request");
  const [numberText, setNumberText] = useState("");
  const [reviewer, setReviewer] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState("");
  const [busy, wrap] = useBusy();
  const number = itemNumber(numberText);
  const source = sources.find((s) => s.id === sourceId);

  const submit = async () => {
    setShown(true);
    setError("");
    if (busy || !source || number === null || !reviewer) return;
    await wrap(async () => {
      try {
        const r = await api.linkExternalReview(projectId, { sourceId: source.id, kind, number, reviewer });
        const what = externalReviewWords(r.link, Date.now()).label;
        toast(r.created ? `Linked ${what}` : `${what} is already linked`);
        await onLinked();
      } catch (e) { setError(linkRefusal(toPortalError(e), source.scope)); }
    });
  };

  const members: ScopeMember[] = people.data ?? [];
  return (
    <div style={{ ...stack, padding: "var(--sp-3)", border: "1px solid var(--hair)", borderRadius: "var(--r-lg)" }}>
      <Select label="Source" value={sourceId} disabled={busy} options={sources.map((s) => ({ value: s.id, label: s.scope }))} onChange={setSourceId} />
      <div style={{ display: "flex", gap: "var(--sp-2)" }}>
        <Select label="Kind" value={kind} disabled={busy} options={KINDS} onChange={setKind} width={160} />
        <div style={{ flex: 1 }}>
          <Field label="Number" value={numberText} placeholder="42" disabled={busy} onInput={setNumberText} onEnter={() => void submit()}
            error={shown && number === null ? "Enter the item's number, like 42." : undefined} />
        </div>
      </div>
      <Select label="Reviewer" value={reviewer} disabled={busy || !people.data}
        options={[{ value: "", label: people.error ? "Could not load the project's members" : people.data ? "Choose a teammate" : "Loading…" }, ...members.map((m) => ({ value: m.userId, label: m.name || m.email }))]}
        onChange={setReviewer} hint={shown && !reviewer ? "Choose who reviews it. The review task goes to their inbox." : "The review task goes to their inbox."} />
      {error && <p role="alert">{error}</p>}
      <div style={{ display: "flex", gap: "var(--sp-2)", justifyContent: "flex-end" }}>
        <Button disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button kind="primary" disabled={busy} onClick={() => void submit()}>Link item</Button>
      </div>
    </div>
  );
}
