// Settings, Privacy and data (D7, D13): what protects your data and how well, the recovery key, passphrase,
// who may receive private content, how long things are kept, what is sealed, export and Delete Browsing Data.
import { useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Pill, ProgressLine, Segmented } from "@mini/kit";
import { api, type DataProtectionStatus, type RecoveryDoc, type RetentionClass } from "../../api/client";
import { useAction, useLoad } from "../common/hooks";
import { ConfirmDialog, ErrorState, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { LockedPanel, PassphraseSetup, RecoveryKeyBox, downloadText } from "../onboarding/Recovery";
import { daysLabel, parseDays, passphraseProblem } from "../onboarding/recoveryModel";
import { SectionHead } from "./SettingsUi";

type Release = "ask" | "allow" | "deny";
const RELEASE: { key: "cli" | "mcp" | "integration"; title: string; sub: string }[] = [
  { key: "cli", title: "Command line", sub: "mini call and scripts on this computer" },
  { key: "mcp", title: "External agents (MCP)", sub: "Claude Code, Cursor and other connected agents" },
  { key: "integration", title: "Other apps", sub: "One app reading another app's private content" },
];
const CLASSES: { id: RetentionClass; title: string; sub: string }[] = [
  { id: "transcripts", title: "Chats, terminal text and voice transcripts", sub: "Counted from the last activity in a conversation." },
  { id: "audit", title: "Activity and request details", sub: "The audit log." },
  { id: "history", title: "Browsing history", sub: "Kept until you clear it unless you set a period." },
];
const SOURCE: Record<string, string> = { org_max: "Your organization limits this.", org_hold: "Your organization keeps this for at least this long." };

export function Privacy(_props: PageProps) {
  const st = useLoad(() => api.dpStatus(), []);
  const s = st.data;
  return (
    <>
      <SectionHead title="Privacy and data" sub="Chats, terminal text, history and activity are encrypted on this computer. Only Mini can open them." />
      {st.error && !s ? <ErrorState error={st.error} onRetry={st.reload} title="Mini cannot read its protection status" />
        : !s ? <Loading rows={4} />
        : s.state === "needs_setup" ? <Card title="Choose a passphrase"><PassphraseSetup why={s.why} onDone={() => void st.reload()} /></Card>
        : s.state === "locked" ? <Card title="Locked"><LockedPanel st={s} onUnlocked={() => void st.reload()} /></Card>
        : <Ready s={s} reload={() => void st.reload()} />}
    </>
  );
}

function Card({ title, sub, children }: { title: string; sub?: string; children?: any }) {
  return (
    <section class="card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10, marginTop: 14 }}>
      <div><b style={{ fontSize: 14 }}>{title}</b>{sub && <div class="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{sub}</div>}</div>
      {children}
    </section>
  );
}

const LEVEL_NOTE: Record<string, string> = {
  Strong: "The key is in this computer's keychain and only Mini can ask for it.",
  Standard: "The key is in this computer's keychain. Other programs you run could ask for it too.",
  Passphrase: "Your passphrase guards the key. It is as strong as the passphrase.",
  Weak: "The key sits in a file next to your data. This only stops other user accounts. Use a passphrase or a keychain.",
};
const SLOT: Record<string, string> = { os: "this computer's keychain", recovery: "your recovery key", passphrase: "your passphrase" };

function Ready({ s, reload }: { s: DataProtectionStatus; reload: () => void }) {
  return (
    <>
      <Status s={s} />
      <RecoverySection s={s} reload={reload} />
      <PassphraseSection s={s} reload={reload} />
      <ReleaseSection />
      <RetentionSection />
      <SealedSection />
      <ExportSection />
    </>
  );
}

function Status({ s }: { s: DataProtectionStatus }) {
  const m = s.migration;
  const level = s.protection ?? s.keystore.level;
  return (
    <Card title="Status">
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Pill kind={level === "Weak" ? "warn" : "ok"} dot>{level}</Pill>
        <span style={{ fontSize: 13 }}>Unlocked with {SLOT[s.unlockedBy ?? "os"]}.</span>
      </div>
      <div class="muted" style={{ fontSize: 12.5 }}>{LEVEL_NOTE[level] ?? ""} Keystore: {s.keystore.backend}{s.keystore.available ? "" : " (not available now)"}.</div>
      {m.running || (m.needed && m.state) ? (
        <div>
          <div style={{ fontSize: 12.5, marginBottom: 4 }}>{m.running ? "Sealing existing data..." : "Sealing existing data is paused."} {m.state ? `${m.state.sealed} of ${m.state.total} values` : ""}</div>
          <ProgressLine value={m.state?.fraction ?? 0} />
        </div>
      ) : m.needed ? <div class="muted" style={{ fontSize: 12.5 }}>{m.unsealed} older values are still plain. They are sealed once you have saved your recovery key.</div> : null}
    </Card>
  );
}

function RecoverySection({ s, reload }: { s: DataProtectionStatus; reload: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [doc, setDoc] = useState<RecoveryDoc | undefined>();
  const [saved, setSaved] = useState(false);
  const act = useAction();
  const regen = async () => { const r = await act.run(() => api.dpRegenerate(true)); if (r) { setDoc(r.recovery); setConfirm(false); setSaved(false); } };
  const done = async () => { await act.run(() => api.dpAcknowledge()); setDoc(undefined); reload(); };
  return (
    <Card title="Recovery key" sub={s.recovery?.acknowledged ? `Saved. Key check ${s.recovery.fingerprint ?? ""}` : "Not confirmed as saved yet."}>
      <div class="muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>A new key makes the old sheet useless and replaces the keys that seal your data. Mini re-seals everything in the background, then forgets the old keys. Do this if you think the old key leaked.</div>
      <div><Button onClick={() => setConfirm(true)}>Make a new recovery key</Button></div>
      {confirm && <ConfirmDialog title="Make a new recovery key?" sub="The old key stops working at once." confirm="Make new key" busy={act.busy} error={act.error} onConfirm={() => void regen()} onClose={() => setConfirm(false)}>
        <div style={{ fontSize: 13, lineHeight: 1.5 }}>Mini will show the new key once. Save it before you close the window. Re-sealing runs in the background and can take a minute on a large profile.</div>
      </ConfirmDialog>}
      {doc && (
        <Dialog title="Your new recovery key" sub="Save it now. Mini cannot show it again." width={560} onClose={() => { /* must confirm */ }}
          footer={<Button kind="primary" disabled={!saved || act.busy} onClick={() => void done()}>Done</Button>}>
          <RecoveryKeyBox doc={doc} />
          <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10, fontWeight: 600, fontSize: 13.5 }}><input type="checkbox" checked={saved} onChange={(e) => setSaved((e.target as HTMLInputElement).checked)} />I saved my recovery key</label>
          <ErrorNote error={act.error} />
        </Dialog>
      )}
    </Card>
  );
}

function PassphraseSection({ s, reload }: { s: DataProtectionStatus; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [p, setP] = useState(""); const [p2, setP2] = useState("");
  const act = useAction();
  const save = async () => { if (passphraseProblem(p, p2)) return; const r = await act.run(() => api.dpSetPassphrase(p)); setP(""); setP2(""); if (r) { setOpen(false); reload(); } };
  return (
    <Card title="Passphrase" sub={s.hasPassphrase ? "A passphrase also opens your data." : "Optional. Adds a passphrase as another way to open your data."}>
      {open && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, maxWidth: 360 }}>
          <Field label="New passphrase" type="password" value={p} onInput={setP} autoFocus />
          <Field label="Repeat passphrase" type="password" value={p2} onInput={setP2} onEnter={() => void save()} error={p2 ? passphraseProblem(p, p2) : undefined} />
          <ErrorNote error={act.error} />
          <div style={{ display: "flex", gap: 8 }}><Button kind="primary" disabled={act.busy || !!passphraseProblem(p, p2)} onClick={() => void save()}>{act.busy ? "Working..." : "Save passphrase"}</Button><Button kind="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
        </div>
      )}
      {!open && (
        <div style={{ display: "flex", gap: 8 }}>
          <Button onClick={() => setOpen(true)}>{s.hasPassphrase ? "Change passphrase" : "Add passphrase"}</Button>
          {s.hasPassphrase && <Button kind="ghost" disabled={act.busy || !s.hasOsSlot} onClick={async () => { if (await act.run(() => api.dpRemovePassphrase())) reload(); }}>Remove passphrase</Button>}
        </div>
      )}
      {s.hasPassphrase && !s.hasOsSlot && <div class="muted" style={{ fontSize: 12.5 }}>This computer has no keychain Mini can use, so the passphrase cannot be removed.</div>}
      {!open && <ErrorNote error={act.error} />}
    </Card>
  );
}

function ReleaseSection() {
  const cfg = useLoad(() => api.coreSettings(), []);
  const act = useAction();
  const val = (k: string): Release => { const v = (cfg.data as any)?.[`privacy.release.${k}`]; return v === "allow" || v === "deny" ? v : "ask"; };
  const set = async (k: string, v: Release) => { await act.run(() => api.saveCoreSettings({ [`privacy.release.${k}`]: v })); void cfg.reload(); };
  return (
    <Card title="Who can receive private content" sub="Titles, counts and ids are always available. Content waits for your approval by default.">
      {RELEASE.map((r) => (
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 600 }}>{r.title}</div><div class="muted" style={{ fontSize: 12 }}>{r.sub}</div></div>
          <Segmented<Release> label={r.title} value={val(r.key)} onChange={(v) => void set(r.key, v)} items={[{ value: "ask", label: "Ask" }, { value: "allow", label: "Allow" }, { value: "deny", label: "Never" }]} />
        </div>
      ))}
      <ErrorNote error={act.error} />
    </Card>
  );
}

function RetentionSection() {
  const r = useLoad(() => api.dpRetention(), []);
  const [draft, setDraft] = useState<Partial<Record<RetentionClass, string>>>({});
  const act = useAction();
  const d = r.data;
  if (!d) return <Card title="How long Mini keeps things">{r.error ? <ErrorNote error={r.error} /> : <Loading rows={2} />}</Card>;
  const shown = (c: RetentionClass) => draft[c] ?? String(d.classes[c].personDays);
  const changed = CLASSES.filter((c) => draft[c.id] !== undefined && parseDays(draft[c.id]!) !== d.classes[c.id].personDays);
  const bad = CLASSES.some((c) => draft[c.id] !== undefined && parseDays(draft[c.id]!) === undefined);
  const save = async () => {
    const body: Partial<Record<RetentionClass, number>> = {};
    for (const c of changed) body[c.id] = parseDays(draft[c.id]!)!;
    const v = await act.run(() => api.dpSaveRetention(body));
    if (v) { r.set(v); setDraft({}); }
  };
  return (
    <Card title="How long Mini keeps things" sub="Older items are deleted once a day. 0 keeps them until you delete them.">
      {d.preview.count > 0 && d.preview.answered === null && (
        <div class="card" style={{ padding: 12 }}>
          <div style={{ fontSize: 13 }}>{d.preview.count} conversations and saved terminal texts are older than {d.classes.transcripts.days} days and will be deleted soon.</div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <Button size="sm" onClick={async () => { const v = await act.run(() => api.dpRetentionAnswer("keep")); if (v) r.set(v); }}>Keep them</Button>
            <Button size="sm" kind="danger" onClick={async () => { const v = await act.run(() => api.dpRetentionAnswer("delete")); if (v) r.set(v); }}>Delete them</Button>
          </div>
        </div>
      )}
      {CLASSES.map((c) => {
        const info = d.classes[c.id];
        return (
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{c.title}</div>
              <div class="muted" style={{ fontSize: 12 }}>{c.sub} Now: {daysLabel(info.days)}.{SOURCE[info.source] ? ` ${SOURCE[info.source]}` : ""}</div>
            </div>
            <Field label={undefined} placeholder="days" width={90} value={shown(c.id)} onInput={(v) => setDraft({ ...draft, [c.id]: v })} error={draft[c.id] !== undefined && parseDays(draft[c.id]!) === undefined ? "0 to 3650" : undefined} />
          </div>
        );
      })}
      <ErrorNote error={act.error} />
      <div><Button kind="primary" disabled={!changed.length || bad || act.busy} onClick={() => void save()}>{act.busy ? "Saving..." : "Save"}</Button></div>
      <ClearHistory />
    </Card>
  );
}

function ClearHistory() {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<number | undefined>();
  const act = useAction();
  return (
    <div style={{ borderTop: "1px solid var(--hair)", paddingTop: 10 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <div style={{ flex: 1, fontSize: 13 }}><b>Delete browsing data</b><div class="muted" style={{ fontSize: 12 }}>Clears your browsing history everywhere Mini keeps it.{done !== undefined ? ` Cleared ${done} visits.` : ""}</div></div>
        <Button kind="danger" onClick={() => setOpen(true)}>Delete history</Button>
      </div>
      {open && <ConfirmDialog title="Delete all browsing history?" sub="Visits by you and by the agent are deleted. This cannot be undone." confirm="Delete history" danger busy={act.busy} error={act.error}
        onConfirm={async () => { const r = await act.run(() => api.clearBrowsingHistory({})); if (r) { setDone(r.cleared); setOpen(false); } }} onClose={() => setOpen(false)} />}
    </div>
  );
}

function SealedSection() {
  const d = useLoad(() => api.dpSealed(), []);
  return (
    <Card title="What is sealed" sub="Sealed means encrypted on disk and opened only inside Mini.">
      {d.data ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
          <div><b style={{ fontSize: 12.5 }}>Sealed</b><ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6 }}>{d.data.sealed.map((x) => <li>{x.label}</li>)}</ul></div>
          <div><b style={{ fontSize: 12.5 }}>Not sealed</b><ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6 }}>{d.data.visible.map((x) => <li>{x}</li>)}</ul></div>
        </div>
      ) : d.error ? <ErrorNote error={d.error} /> : <Loading rows={2} />}
    </Card>
  );
}

function ExportSection() {
  const act = useAction();
  return (
    <Card title="Export my data" sub="Saves your chats, memory, terminal text, history and activity as one file, decrypted. Keep the file as private as the data in it.">
      <div><Button onClick={async () => { const doc = await act.run(() => api.dpExport()); if (doc) downloadText(`mini-export-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(doc, null, 2), "application/json"); }} disabled={act.busy}>{act.busy ? "Preparing..." : "Export my data"}</Button></div>
      <ErrorNote error={act.error} />
    </Card>
  );
}
