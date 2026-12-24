// Moving one project to another portal (Prompt 37). The export dialog previews
// what travels and what stays behind before any bundle exists; the import
// dialog makes the owner decide, per person, who they become here, then shows
// the receipt: what moved, what stayed, and who has access now. All rules live
// in the server; ../projectmove holds the pure helpers and the wire types.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, FilePicker, Pill, Section, Select } from "@mini/kit";
import * as api from "../portal";
import { toPortalError } from "../host";
import { snapshotLabel } from "../collab";
import { bare } from "../util";
import { Async, Avatar, downloadText, Failed, Note, run, useBusy, useResource } from "../kitx";
import {
  bundleFileName, countsText, eligibleArtifacts, identityMap, initialChoice, parseBundle, receiptSummary,
  mustBeMapped, sharedTargets, undecided, usedAsText,
  type ExportPreview, type IdentityChoice, type ImportReceipt, type MoveBundle, type MoveExcluded,
} from "../projectmove";

function Excluded({ items, title = "Stays behind" }: { items: MoveExcluded[]; title?: string }) {
  return (
    <Section title={title} sub="Never part of a project export.">
      <ul class="portal-list" aria-label={title}>
        {items.map((e) => (
          <li key={e.what} class="portal-row" style={{ display: "block" }}>
            <strong>{e.what}</strong>{e.count != null ? ` (${e.count})` : ""}
            <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>{e.reason}</div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Preview, choose shared artifacts, then download the bundle. */
export function ExportProjectDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const currentPreview = useRef<ExportPreview>();
  const res = useResource<ExportPreview>(async () => {
    currentPreview.current = undefined;
    const preview = await api.previewProjectExport(projectId);
    if (preview?.project?.id !== projectId) throw new Error("Portal did not return the export preview for the selected project.");
    return preview;
  }, [projectId]);
  const previewReady = res.data?.project.id === projectId && !res.loading && !res.error;
  currentPreview.current = previewReady ? res.data : undefined;
  const [picked, setPicked] = useState<{ project: string; ids: Set<string> } | null>(null);
  const exactPick = useRef<typeof picked>(null);
  const [retired, setRetired] = useState<{ project: string; count: number }>();
  const [busy, wrap] = useBusy();
  const lifetime = useMemo(() => new AbortController(), [projectId]);
  useLayoutEffect(() => () => lifetime.abort(), [lifetime]);
  const exporting = useRef(false);
  const close = () => { if (!lifetime.signal.aborted) { lifetime.abort(); onClose(); } };
  const chosen = (p: ExportPreview, choice = picked) => new Set(eligibleArtifacts(p)
    .filter(artifact => choice?.project === p.project.id ? choice.ids.has(artifact.id) : artifact.selected)
    .map(artifact => artifact.id));
  useLayoutEffect(() => {
    const preview = currentPreview.current;
    const choice = exactPick.current;
    if (!preview || choice?.project !== preview.project.id) return;
    const ids = chosen(preview, choice);
    const count = choice.ids.size - ids.size;
    if (count <= 0) return;
    const next = { project: preview.project.id, ids };
    exactPick.current = next;
    setPicked(next);
    setRetired(previous => ({ project: next.project, count: count + (previous?.project === next.project ? previous.count : 0) }));
  }, [res.data, previewReady]);
  const save = async (p: ExportPreview) => {
    if (lifetime.signal.aborted || exporting.current || currentPreview.current !== p || p.project.id !== projectId) return;
    exporting.current = true;
    try {
      await wrap(() => run(
        { done: (b: MoveBundle) => `Saved ${bundleFileName(b.manifest)}`, signal: lifetime.signal },
        async () => {
          const b = await api.exportProject(projectId, [...chosen(p, exactPick.current)]);
          if (!lifetime.signal.aborted && !downloadText(bundleFileName(b.manifest), JSON.stringify(b, null, 2), "application/json")) {
            throw new Error("The browser blocked the download.");
          }
          return b;
        },
        close,
      ));
    } finally { exporting.current = false; }
  };
  return (
    <Dialog title="Export project" sub="Preview what travels before a file is made." width={600} onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" disabled={busy || !previewReady} onClick={() => previewReady && res.data && save(res.data)}>{busy ? "Exporting…" : "Export"}</Button></>}>
      <Async res={{ ...res, data: res.data?.project.id === projectId ? res.data : undefined }}>
        {(p) => {
          const sel = chosen(p);
          const toggle = (id: string, on: boolean) => {
            if (lifetime.signal.aborted || exporting.current || currentPreview.current !== p || p.project.id !== projectId) return;
            const ids = new Set(chosen(p, exactPick.current));
            if (on) ids.add(id); else ids.delete(id);
            const next = { project: p.project.id, ids };
            exactPick.current = next;
            setPicked(next);
            setRetired(undefined);
          };
          const eligible = eligibleArtifacts(p);
          const blocked = p.artifacts.filter((a) => !a.eligible);
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
              <Section title={`What moves with ${p.project.name}`}><p class="muted" style={{ fontSize: "var(--fs-sm)" }}>{countsText(p.counts)}</p></Section>
              <Section title="Shared artifacts" sub="Only the ones you tick travel.">
                {retired?.project === p.project.id && <p role="status">
                  {retired.count === 1 ? "A previously selected artifact was removed from this export." : `${retired.count} previously selected artifacts were removed from this export.`} Review the current selection before exporting.
                </p>}
                {eligible.length === 0 ? <Note>No shared artifacts can travel.</Note> : eligible.map((a) => (
                  <Checkbox key={a.id} checked={sel.has(a.id)} label={a.title} sub={snapshotLabel(a.kind)} disabled={busy || !previewReady} onChange={(on) => toggle(a.id, on)} />
                ))}
                {blocked.map((a) => <Note key={a.id} icon="lock">{a.title}: {a.reason}</Note>)}
              </Section>
              <Section title="People named in the project" sub="Names only. The importer decides who they become.">
                <ul class="portal-list" aria-label="People named in the project">
                  {p.identities.map((i) => <li key={i.sourceUserId} class="portal-row"><Avatar name={i.name} size={24} /><span class="ell" style={{ flex: 1 }}>{i.name}</span><span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{usedAsText(i.usedAs)}</span></li>)}
                </ul>
              </Section>
              {p.unavailableLinks > 0 && <Note icon="link">{p.unavailableLinks === 1 ? "1 link points at something that does not move; it will read as unavailable." : `${p.unavailableLinks} links point at things that do not move; they will read as unavailable.`}</Note>}
              <Excluded items={p.excluded} />
            </div>
          );
        }}
      </Async>
    </Dialog>
  );
}

/** Choose a bundle, map every person, import, then show the receipt. */
export function ImportProjectDialog({ org, workspaces, onClose, onImported }: { org: string; workspaces: { id: string; name: string }[]; onClose: () => void; onImported?: () => void }) {
  const people = useResource(() => api.members(org), [org]);
  const activePeople = (people.data ?? []).filter(m => m.status === "active" || !m.status);
  const confirmedPeople = useRef<typeof activePeople>();
  confirmedPeople.current = people.error || people.loading ? undefined : activePeople;
  const retryingPeople = useRef(false);
  const retryPeople = async () => {
    if (retryingPeople.current || people.loading || !people.error) return;
    retryingPeople.current = true;
    try { await people.reload(); } finally { retryingPeople.current = false; }
  };
  const [options, showOptions] = useState({ workspaceId: workspaces[0]?.id ?? "", name: "", choice: {} as IdentityChoice });
  const currentOptions = useRef(options);
  const editOptions = (edit: (previous: typeof options) => typeof options) => {
    const next = edit(currentOptions.current);
    currentOptions.current = next;
    showOptions(next);
  };
  const { workspaceId, name, choice } = options;
  const destinations = useRef(workspaces);
  destinations.current = workspaces;
  const destinationAvailable = workspaces.some(w => w.id === workspaceId);
  const [picked, setPicked] = useState<{ bundle: MoveBundle; read: number } | null>(null);
  const bundle = picked?.bundle;
  const [fileErr, setFileErr] = useState("");
  const [reading, setReading] = useState(false);
  const [fileName, setFileName] = useState("");
  const fileRead = useRef(0);
  const lastReviewedBundle = useRef<{ bundle: string; identities: string }>();
  const composingName = useRef<number>();
  const [receipt, setReceipt] = useState<ImportReceipt | null>(null);
  const [unconfirmedDestination, setUnconfirmedDestination] = useState<string | null>(null);
  const [busy, wrap] = useBusy();
  const importing = useRef(false);
  const awaitingReview = useRef(false);
  const mayEdit = () => !importing.current && !awaitingReview.current;
  const editingBlocked = busy || unconfirmedDestination !== null;

  useEffect(() => () => { fileRead.current++; }, []);
  const pick = async (f: File | null | undefined) => {
    if (!mayEdit()) return;
    const read = ++fileRead.current;
    setPicked(null); setFileErr(""); setReading(!!f); setFileName(f?.name ?? "");
    if (!f) return;
    try {
      const text = await f.text();
      if (read !== fileRead.current) return;
      const r = parseBundle(text);
      if ("error" in r) { setFileErr(r.error); return; }
      const { exportId, payloadSha256, source, identities } = r.bundle.manifest;
      const bundleId = JSON.stringify([org, exportId, payloadSha256, source.orgId, source.workspaceId, source.projectId]);
      const mappingKey = JSON.stringify(identities);
      const sameBundle = lastReviewedBundle.current?.bundle === bundleId;
      const sameMapping = sameBundle && lastReviewedBundle.current?.identities === mappingKey;
      lastReviewedBundle.current = { bundle: bundleId, identities: mappingKey };
      const available = new Set(confirmedPeople.current?.map(member => member.userId));
      editOptions(prev => {
        const choice = initialChoice(identities);
        if (sameMapping) for (const { sourceUserId } of identities) {
          const prior = prev.choice[sourceUserId];
          if (prior === null || typeof prior === "string" && available.has(prior)) choice[sourceUserId] = prior;
        }
        return { ...prev, name: sameBundle ? prev.name : "", choice };
      });
      setPicked({ bundle:r.bundle, read });
    } catch {
      if (read === fileRead.current) setFileErr("Could not read the selected project file. Choose it again or select another file.");
    } finally {
      if (read === fileRead.current) setReading(false);
    }
  };

  if (receipt) return <ImportReceiptDialog receipt={receipt} onClose={onClose} />;

  const ids = bundle?.manifest.identities ?? [];
  const open = undecided(ids, choice);
  const deciders = mustBeMapped(ids, choice);
  const map = identityMap(ids, choice);
  const shared = sharedTargets(choice);
  const close = () => {
    if (importing.current) return;
    fileRead.current++;
    onClose();
  };
  const reviewAgain = () => {
    if (importing.current || !awaitingReview.current) return;
    awaitingReview.current = false;
    setUnconfirmedDestination(null);
  };
  const submit = async () => {
    if (!mayEdit() || reading || !picked || picked.read !== fileRead.current || composingName.current === picked.read) return;
    const selected = currentOptions.current;
    const reviewedMap = identityMap(picked.bundle.manifest.identities, selected.choice);
    const destination = destinations.current.find(w => w.id === selected.workspaceId);
    if (!reviewedMap || !destination) return;
    const unconfirmed = () => {
      if (picked.read === fileRead.current) {
        awaitingReview.current = true;
        setUnconfirmedDestination(destination.name);
      }
      return new Error("Portal did not confirm the exact project import. Check the destination workspace before trying again.");
    };
    importing.current = true;
    try {
      await wrap(() => run(
        { done: (r: ImportReceipt) => r.alreadyImported ? "Already imported; nothing new was created." : `Imported ${r.project.name}` },
        async () => {
          const r = await api.importProject(selected.workspaceId, { bundle: picked.bundle, identityMap: reviewedMap, name: selected.name.trim() || undefined })
            .catch(e => {
              const error = toPortalError(e);
              // A lost reply can follow a committed import. A structured refusal stays a normal review error.
              if (error.status === 408 || error.status >= 500 ||
                  (error.status < 400 && ["network_error", "upstream_error", "timeout"].includes(error.code))) throw unconfirmed();
              throw e;
            });
          const { exportId, payloadSha256 } = picked.bundle.manifest;
          if (r?.exportId !== exportId || r.payloadSha256 !== payloadSha256 || !r.project?.id ||
              bare(r.project.workspaceId) !== bare(selected.workspaceId)) {
            throw unconfirmed();
          }
          setReceipt(r);
          return r;
        },
        onImported,
      ));
    } finally { importing.current = false; }
  };
  const opts = activePeople.map(m => ({ value: m.userId, label: m.name || m.email }));

  return (
    <Dialog title="Import project" sub="Nothing is shared until you say who each person becomes here." width={600} onClose={busy ? undefined : close}
      footer={<>
        <Button disabled={busy} onClick={close}>{unconfirmedDestination === null ? "Cancel" : "Close"}</Button>
        {unconfirmedDestination === null
          ? <Button key="import" kind="primary" disabled={busy || reading || !bundle || !map || !destinationAvailable} onClick={submit}>{busy ? "Importing…" : "Import"}</Button>
          : <Button key="review" kind="primary" disabled={busy} onClick={reviewAgain}>Review import again</Button>}
      </>}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
        {unconfirmedDestination !== null && <div role="alert">
          <Note icon="warn"><strong>Import not confirmed.</strong> The project may already be in {unconfirmedDestination}.
            Check Projects in that workspace before importing again.</Note>
        </div>}
        <FilePicker label="Project file (.miniproject.json)" invalid={!!fileErr} describedBy="project-file-e" accept=".json,application/json" disabled={editingBlocked} onFiles={(fs) => void pick(fs[0])} />
        {reading && <p role="status">Reading the selected project file…</p>}
        {bundle && <span class="muted">Selected file: {fileName}</span>}
        {fileErr && <div id="project-file-e" role="alert" style={{ color: "var(--danger-ink)" }}>{fileErr}</div>}
        {bundle && (
          <>
            <Section title={`From: ${bundle.manifest.source.projectName}`} sub={countsText(bundle.manifest.counts)}>{null}</Section>
            <Select label="Into workspace" disabled={editingBlocked} value={destinationAvailable ? workspaceId : ""}
              options={[{ value: "", label: "Choose a workspace…" }, ...workspaces.map((w) => ({ value: w.id, label: w.name }))]}
              onChange={value => { if (mayEdit()) editOptions(prev => ({ ...prev, workspaceId: value })); }} />
            {!destinationAvailable && <Note>Choose an available workspace to continue.</Note>}
            <Field label="Name here (optional)" disabled={editingBlocked} value={name}
              onInput={value => { if (mayEdit()) editOptions(prev => ({ ...prev, name: value })); }}
              onCompositionStart={() => { if (mayEdit() && picked?.read === fileRead.current) composingName.current = picked.read; }}
              onCompositionEnd={value => {
                if (!mayEdit() || picked?.read !== fileRead.current || composingName.current !== picked.read) return;
                editOptions(prev => ({ ...prev, name: value }));
                composingName.current = undefined;
              }}
              placeholder={bundle.manifest.source.projectName} />
            <Section title="Who is who here" sub="Source access never carries over. Leave someone behind and their assignments are reported, not applied.">
              {ids.length > 0 && people.loading && <p role="status">Checking destination people…</p>}
              {ids.length > 0 && people.error && <Failed error="Could not load the people you can map to in this organisation."><Button size="sm" disabled={editingBlocked} onClick={() => void retryPeople()}>Retry people list</Button></Failed>}
              {ids.map((i) => (
                <Select key={i.sourceUserId} label={`${i.name} (${usedAsText(i.usedAs)})`} disabled={editingBlocked} value={choice[i.sourceUserId] === undefined ? "" : choice[i.sourceUserId] ?? "-"}
                  options={[{ value: "", label: "Choose…" }, { value: "-", label: "Leave behind" }, ...opts]}
                  onChange={(v) => { if (mayEdit()) editOptions(prev => ({ ...prev, choice: { ...prev.choice, [i.sourceUserId]: v === "" ? undefined : v === "-" ? null : v } })); }} />
              ))}
              {open.length > 0 && <Note>Decide for {open.map((i) => i.name).join(", ")} to continue.</Note>}
              {deciders.length > 0 && <Note icon="warn">{deciders.map((i) => i.name).join(", ")} owned, wrote, decided or reviewed a decision record. Map each one to someone here; a decision record keeps who made it.</Note>}
              {shared.length > 0 && <Note icon="warn">One person here stands in for several source people. Check that is intended.</Note>}
            </Section>
            <Excluded items={bundle.manifest.excluded} title="Not in this file" />
          </>
        )}
      </div>
    </Dialog>
  );
}

/** What moved, what stayed behind, who has access: the record both owners compare. */
export function ImportReceiptDialog({ receipt, onClose }: { receipt: ImportReceipt; onClose: () => void }) {
  const s = receiptSummary(receipt);
  return (
    <Dialog title={receipt.alreadyImported ? "Already imported" : "Import receipt"} sub={`Export ${receipt.exportId}`} width={600} onClose={onClose}
      footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
        <Section title="Moved" sub={s.moved}>
          <Pill kind="ok">Source access carried: none</Pill>
        </Section>
        <Section title="Stayed behind">
          <ul class="portal-list" aria-label="Stayed behind">{s.stayed.map((t) => <li key={t} class="portal-row">{t}</li>)}</ul>
        </Section>
        <Section title="Who has access here">
          <ul class="portal-list" aria-label="Who has access here">{s.access.map((t) => <li key={t} class="portal-row">{t}</li>)}</ul>
        </Section>
      </div>
    </Dialog>
  );
}
