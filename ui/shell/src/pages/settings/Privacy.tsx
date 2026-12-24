// Settings, Privacy and data (D7, D13): what protects your data and how well, the recovery key, passphrase,
// lock and auto-lock, backup and restore, who may receive private content, how long things are kept, what is sealed,
// export and Delete Browsing Data, and today's data receipt (PrivacyReceipt.tsx).
import { useEffect, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Pill, ProgressLine, Segmented, textPx, Checkbox } from "@mini/kit";
import { api, type DataProtectionStatus, type RecoveryDoc, type RetentionClass } from "../../api/client";
import { clearBrowsingHistory } from "../../state/historyCleared";
import { labRecall } from "../../state/labs";
import { BROWSED_CLEAR_NOTE, browsedClearedLine } from "../../state/recallBrowsingCleared";
import { useAction, useLoad } from "../common/hooks";
import { ConfirmDialog, ErrorState, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { LockedPanel, PassphraseSetup, RecoveryKeyBox, downloadText } from "../onboarding/Recovery";
import { daysLabel, parseDays, passphraseProblem } from "../onboarding/recoveryModel";
import { SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { LockSection } from "./PrivacyLock";
import { BackupSection } from "./PrivacyBackup";
import { WidgetsSection } from "./PrivacyWidgets";
import { GlanceSection } from "./PrivacyGlance";
import { RecallSection } from "./PrivacyRecall";
import { TapeSection } from "./PrivacyTape";
import { JournalSection } from "./PrivacyJournal";
import { ClipboardSection } from "./PrivacyClipboard";
import { ReceiptSection } from "./PrivacyReceipt";
import { TeamSection } from "./PrivacyTeam";
import { TouchSection } from "./PrivacyTouch";
import { AGENT_STORAGE_NOT_DELETED, CLEAR_AGENT_STORAGE, CLEAR_KINDS, CLEAR_NOT_COVERED, CLEAR_RANGES, CLEAR_WHO, type ClearRange, type ClearWho, agentStorageOffered, clearBody, clearQuestion, clearWarning, clearedLine, levelNote, noKeychain, unlockText } from "./privacyModel";

type Release = "ask" | "allow" | "deny";
const RELEASE: { key: "cli" | "mcp" | "integration"; title: string; sub: string }[] = [
  { key: "cli", title: "Scripts on this computer", sub: "The mini command and scripts that use it" },
  { key: "mcp", title: "Other AI assistants", sub: "Claude Code, Cursor and other connected agents (MCP)" },
  { key: "integration", title: "Other apps", sub: "One app reading another app's private content" },
];
const CLASSES: { id: RetentionClass; title: string; sub: string }[] = [
  { id: "transcripts", title: "Chats, terminal text and voice transcripts", sub: "Counted from the last activity in a conversation." },
  { id: "audit", title: "Activity and request details", sub: "The audit log." },
  { id: "history", title: "Browsing history", sub: "Kept until you clear it unless you set a period." },
];
const SOURCE: Record<string, string> = { org_max: "Your organization limits this.", org_hold: "Your organization keeps this for at least this long." };

export function Privacy(props: PageProps) {
  const st = useLoad(() => api.dpStatus(), []);
  const s = st.data;
  return (
    <>
      <SectionHead title="Privacy and data" sub="Encrypted on this computer. Only Mini can open it." />
      {st.error && !s ? <ErrorState error={st.error} cause={st.cause} onRetry={st.reload} title="Mini cannot read its protection status" safe="Nothing about how your data is protected was changed." />
        : !s ? <Loading rows={4} />
        : s.state === "needs_setup" ? <SettingGroup id="passphrase-setup" title="Choose a passphrase"><div style={{ padding: "var(--sp-2) 0 var(--sp-35)" }}><PassphraseSetup why={s.why} onDone={() => void st.reload()} /></div></SettingGroup>
        : s.state === "locked" ? <SettingGroup id="locked" title="Locked"><div style={{ padding: "var(--sp-2) 0 var(--sp-35)" }}><LockedPanel st={s} onUnlocked={() => void st.reload()} /></div></SettingGroup>
        : <Ready s={s} reload={() => void st.reload()} navigate={props.navigate} />}
      {s && (s.state === "needs_setup" || s.state === "locked" ? <DataLocationLink navigate={props.navigate} /> : null)}
    </>
  );
}

/** UPD-07: a line pointing to Settings › About › Where your data lives (AboutData.tsx), shown in every protection state. */
export function DataLocationLink({ navigate }: { navigate?: PageProps["navigate"] }) {
  return (
    <SettingGroup id="data-location-group">
      <Setting id="data-location-link" title="Where your data lives"
        sub="The folder Mini keeps your data in, what uninstalling keeps, and how to remove it."
        control={navigate ? <Button onClick={() => navigate("settings", { section: "about", row: "data-location" })}>Show in About</Button> : <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>Settings › About</span>} />
    </SettingGroup>
  );
}

function Ready({ s, reload, navigate }: { s: DataProtectionStatus; reload: () => void; navigate?: PageProps["navigate"] }) {
  const protection = [<Status key="status" s={s} />, <RecoverySection key="recovery" s={s} reload={reload} />];
  const usual = [
    <LockSection key="lock" s={s} reload={reload} />,
    <RetentionSection key="retention" />,
    <SettingGroup key="clear" id="clear-history" title="Delete browsing data"><ClearHistory /></SettingGroup>,
  ];
  // What people come for is first: the lock, what is kept, deleting. A protection that needs something done goes before it. Keyed,
  // so a card that moves (the recovery key was just saved) keeps what it is showing.
  return (
    <>
      {needsCare(s) ? [...protection, ...usual] : [...usual, ...protection]}
      <TeamSection />
      <GlanceSection />
      <TouchSection navigate={navigate} />
      <ReceiptSection />
      <RecallSection />
      <TapeSection />
      <JournalSection />
      {/* Simple first (docs/dev/SIMPLE_FIRST.md): the rows most people never change. Search and links open this on their own
          (focusSetting opens a closed disclosure around the row it finds). */}
      <details class="set-disc">
        <summary>More privacy options · passphrase, lock screen widgets, who can read private content, clipboard, backup, export, where your data lives</summary>
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-5)", marginTop: "var(--sp-3)" }}>
          <PassphraseSection s={s} reload={reload} />
          <WidgetsSection />
          <ReleaseSection />
          <ClipboardSection />
          <SealedSection />
          <BackupSection />
          <ExportSection />
          <DataLocationLink navigate={navigate} />
        </div>
      </details>
    </>
  );
}

/** The protection wants something from the person: it is weak, the recovery key is not saved, or older data waits to be encrypted. */
export const needsCare = (s: Pick<DataProtectionStatus, "protection" | "keystore" | "recovery" | "migration">): boolean =>
  (s.protection ?? s.keystore.level) === "Weak" || !s.recovery?.acknowledged || (s.migration.needed && !s.migration.running);

function Status({ s }: { s: DataProtectionStatus }) {
  const m = s.migration;
  const level = s.protection ?? s.keystore.level;
  const note = levelNote(level, s.keystore);
  // In sight only while there is something to do or know about it; otherwise it is what "?" explains.
  const said = `${level === "Weak" ? note : ""}${s.keystore.available ? "" : " The keystore is not available now."}`.trim();
  return (
    <SettingGroup id="privacy-status">
      <Setting id="protection" title="How your data is protected" sub={unlockText(s)} help={level === "Weak" ? undefined : note || undefined}
        control={<Pill kind={level === "Weak" ? "warn" : "ok"} dot>{level}</Pill>} />
      {said && <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "0 0 var(--sp-3)" }}>{said}</div>}
      {m.running || (m.needed && m.state) ? (
        <div style={{ padding: "0 0 var(--sp-3)" }}>
          <div style={{ fontSize: "var(--fs-sm)", marginBottom: "var(--sp-1)" }}>{m.running ? "Encrypting existing data (sealing)…" : "Encrypting existing data (sealing) is paused."} {m.state ? `${m.state.sealed} of ${m.state.total} values` : ""}</div>
          <ProgressLine value={m.state?.fraction ?? 0} />
        </div>
      ) : m.needed ? <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "0 0 var(--sp-3)" }}>{m.unsealed} older values are not encrypted yet. They are encrypted (sealed) once you have saved your recovery key.</div> : null}
    </SettingGroup>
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
    <SettingGroup id="recovery">
      <Setting id="recovery-key" title="Recovery key" sub={s.recovery?.acknowledged ? `Saved. Key check ${s.recovery.fingerprint ?? ""}` : "Not confirmed as saved yet."}
        help="A new key makes the old sheet useless and replaces the keys that seal your data. Mini re-seals everything in the background, then forgets the old keys. Do this if you think the old key leaked."
        control={<Button onClick={() => setConfirm(true)}>Make a new recovery key</Button>} />
      {confirm && <ConfirmDialog title="Make a new recovery key?" sub="The old key stops working at once." confirm="Make new key" busy={act.busy} error={act.error} onConfirm={() => void regen()} onClose={() => setConfirm(false)}>
        <div style={{ fontSize: "var(--fs-body)", lineHeight: 1.5 }}>Mini will show the new key once. Save it before you close the window. Re-sealing runs in the background and can take a minute on a large profile.</div>
      </ConfirmDialog>}
      {doc && (
        // No onClose on purpose: Done (after "I saved my recovery key") is the only way out, so there is no Close button, the
        // scrim does nothing and Escape is not taken. A Close that did nothing would be a control that lies.
        <Dialog title="Your new recovery key" sub="Save it now. Mini cannot show it again." width={560}
          footer={<Button kind="primary" disabled={!saved || act.busy} onClick={() => void done()}>Done</Button>}>
          <RecoveryKeyBox doc={doc} />
          <Checkbox checked={saved} onChange={setSaved} label={<b>I saved my recovery key</b>} />
          <ErrorNote error={act.error} />
        </Dialog>
      )}
    </SettingGroup>
  );
}

function PassphraseSection({ s, reload }: { s: DataProtectionStatus; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [p, setP] = useState(""); const [p2, setP2] = useState("");
  const act = useAction();
  const save = async () => { if (passphraseProblem(p, p2)) return; const r = await act.run(() => api.dpSetPassphrase(p)); setP(""); setP2(""); if (r) { setOpen(false); reload(); } };
  return (
    <SettingGroup id="passphrase-group">
      <Setting id="passphrase" title="Passphrase" sub={s.hasPassphrase ? "A passphrase also opens your data." : "Optional. Adds a passphrase as another way to open your data."}
        help={s.hasPassphrase && !s.hasOsSlot ? `${noKeychain()}, so the passphrase cannot be removed.` : "With a passphrase, Mini asks for it (or your recovery key) when your computer cannot unlock Mini by itself."}
        control={!open ? (
          <div style={{ display: "flex", gap: "var(--sp-2)" }}>
            <Button onClick={() => setOpen(true)}>{s.hasPassphrase ? "Change passphrase" : "Add passphrase"}</Button>
            {s.hasPassphrase && <Button kind="ghost" disabled={act.busy || !s.hasOsSlot} onClick={async () => { if (await act.run(() => api.dpRemovePassphrase())) reload(); }}>Remove passphrase</Button>}
          </div>
        ) : undefined} />
      {open && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", maxWidth: 360, padding: "0 0 var(--sp-35)" }}>
          <Field label="New passphrase" type="password" value={p} onInput={setP} autoFocus />
          <Field label="Repeat passphrase" type="password" value={p2} onInput={setP2} onEnter={() => void save()} error={p2 ? passphraseProblem(p, p2) : undefined} />
          <ErrorNote error={act.error} />
          <div style={{ display: "flex", gap: "var(--sp-2)" }}><Button kind="primary" disabled={act.busy || !!passphraseProblem(p, p2)} onClick={() => void save()}>{act.busy ? "Working…" : "Save passphrase"}</Button><Button kind="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
        </div>
      )}
      {!open && <ErrorNote error={act.error} />}
    </SettingGroup>
  );
}

function ReleaseSection() {
  const cfg = useLoad(() => api.coreSettings(), []);
  const act = useAction();
  const val = (k: string): Release => { const v = (cfg.data as any)?.[`privacy.release.${k}`]; return v === "allow" || v === "deny" ? v : "ask"; };
  const set = async (k: string, v: Release) => { await act.run(() => api.saveCoreSettings({ [`privacy.release.${k}`]: v })); void cfg.reload(); };
  return (
    <SettingGroup id="release" title="Who can receive private content" sub="Titles, counts and ids are always available. Content waits for your approval by default.">
      {RELEASE.map((r) => (
        <Setting id={`release-${r.key}`} title={r.title} sub={r.sub}
          control={<Segmented<Release> kind="choice" label={r.title} value={val(r.key)} onChange={(v) => void set(r.key, v)} items={[{ value: "ask", label: "Ask" }, { value: "allow", label: "Allow" }, { value: "deny", label: "Never" }]} />} />
      ))}
      <ErrorNote error={act.error} />
    </SettingGroup>
  );
}

function RetentionSection() {
  const r = useLoad(() => api.dpRetention(), []);
  const [draft, setDraft] = useState<Partial<Record<RetentionClass, string>>>({});
  const act = useAction();
  const d = r.data;
  if (!d) return <SettingGroup id="retention" title="How long Mini keeps things">{r.error ? <ErrorNote error={r.error} /> : <Loading rows={2} />}</SettingGroup>;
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
    <SettingGroup id="retention" title="How long Mini keeps things" sub="Older items are deleted once a day. 0 keeps them until you delete them.">
      {d.preview.count > 0 && d.preview.answered === null && (
        <div style={{ padding: "var(--sp-1) 0 var(--sp-3)" }}>
          <div style={{ fontSize: "var(--fs-body)" }}>{d.preview.count} conversations and saved terminal texts are older than {d.classes.transcripts.days} days and will be deleted soon.</div>
          <div style={{ display: "flex", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
            <Button size="sm" onClick={async () => { const v = await act.run(() => api.dpRetentionAnswer("keep")); if (v) r.set(v); }}>Keep older items</Button>
            <Button size="sm" kind="danger" onClick={async () => { const v = await act.run(() => api.dpRetentionAnswer("delete")); if (v) r.set(v); }}>Delete older items</Button>
          </div>
        </div>
      )}
      {CLASSES.map((c) => {
        const info = d.classes[c.id];
        return (
          <Setting id={`retention-${c.id}`} title={c.title} help={c.sub} sub={`Now: ${daysLabel(info.days)}.${SOURCE[info.source] ? ` ${SOURCE[info.source]}` : ""}`}
            control={<Field label={undefined} ariaLabel={`${c.title}, days to keep`} placeholder="days" width={90} value={shown(c.id)} onInput={(v) => setDraft({ ...draft, [c.id]: v })} error={draft[c.id] !== undefined && parseDays(draft[c.id]!) === undefined ? "0 to 3650" : undefined} />} />
        );
      })}
      <ErrorNote error={act.error} />
      <div style={{ padding: "var(--sp-1) 0 var(--sp-3)" }}><Button kind="primary" disabled={!changed.length || bad || act.busy} onClick={() => void save()}>{act.busy ? "Saving…" : "Save"}</Button></div>
    </SettingGroup>
  );
}

/**
 * Delete browsing data (SET-23): whose visits, the time range, what it covers, then the button that deletes. Only what the host's
 * clear op supports is offered (privacyModel.ts CLEAR_WHO); the result line is the op's own count. Exported for its test.
 */
export function ClearHistory() {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<{ visits: number; sites?: number; storageMissing?: boolean } | undefined>();
  // Half-remembered (labs.recall): how many pages the same clear took out of the layout history, said only while the lab is on.
  const [pages, setPages] = useState(0);
  const recall = labRecall.value;
  const [range, setRange] = useState<ClearRange>("all");
  const [who, setWho] = useState<ClearWho>("everyone");
  // Agent storage is deleted only when asked for, and the host takes that only for everyone's visits over all time.
  const [withStorage, setWithStorage] = useState(false);
  const offerStorage = agentStorageOffered(range, who);
  const dropStorage = offerStorage && withStorage;
  // A tick must not outlive the row: narrowing the range hides it, and widening again must not bring back a tick nobody can see.
  useEffect(() => { if (!offerStorage) setWithStorage(false); }, [offerStorage]);
  const act = useAction();
  return (
    <>
      <Setting id="delete-history-who" title="Whose visits" sub={who === "agent" ? "Every page the agent opened, from any time." : "Your visits and the agent's."}
        control={<Segmented<ClearWho> kind="choice" label="Whose visits" items={CLEAR_WHO} value={who} onChange={setWho} />} />
      {/* The range comes first: it is chosen before the button that acts on it. The agent-only clear has no range. */}
      {who === "everyone" && (
        <Setting id="delete-history-range" title="Time range" sub="How far back to delete."
          control={<Segmented kind="choice" label="Time range" items={CLEAR_RANGES.map(({ value, label }) => ({ value, label }))} value={range} onChange={setRange} />} />
      )}
      <Setting id="delete-history-kinds" title="What is deleted" sub={CLEAR_KINDS} help={recall && who === "everyone" ? `${CLEAR_NOT_COVERED} ${BROWSED_CLEAR_NOTE}` : CLEAR_NOT_COVERED} />
      {offerStorage && (
        <Setting id="delete-history-agent-storage" title={CLEAR_AGENT_STORAGE.title} sub={CLEAR_AGENT_STORAGE.sub}
          control={<Checkbox checked={withStorage} onChange={setWithStorage} label={CLEAR_AGENT_STORAGE.label} />} />
      )}
      <Setting id="delete-history" title="Delete browsing data" sub="Clears your browsing history everywhere Mini keeps it. Passwords and bookmarks are never part of this."
        control={<Button kind="danger" onClick={() => setOpen(true)}>Delete history</Button>} />
      {done !== undefined && <div role="status" data-cleared="" style={{ fontSize: "var(--fs-sm)", padding: "0 0 var(--sp-2)" }}>{clearedLine(done.visits, done.sites)}{done.storageMissing ? ` ${AGENT_STORAGE_NOT_DELETED}` : ""}{recall && pages > 0 ? ` ${browsedClearedLine(pages)}` : ""}</div>}
      {open && <ConfirmDialog title={clearQuestion(range, who, dropStorage)} sub={clearWarning(who, dropStorage)} confirm="Delete history" danger busy={act.busy} error={act.error}
        onConfirm={async () => { const r = await act.run(() => clearBrowsingHistory(clearBody(range, who, Date.now(), dropStorage))); if (r) { setDone({ visits: r.cleared, sites: r.agentStorage, ...(dropStorage && r.agentStorage === undefined ? { storageMissing: true } : {}) }); setPages(r.layoutPages ?? 0); setOpen(false); } }} onClose={() => setOpen(false)} />}
    </>
  );
}

function SealedSection() {
  const d = useLoad(() => api.dpSealed(), []);
  return (
    <SettingGroup id="sealed" title="What is encrypted" sub="Encrypted on disk and opened only inside Mini. Mini calls this sealed.">
      {d.data ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: "var(--sp-4)", padding: "var(--sp-2) 0 var(--sp-35)" }}>
          <div><b style={{ fontSize: textPx(12.5) }}>Encrypted</b><ul style={{ margin: "var(--sp-1) 0 0", paddingLeft: 18, fontSize: textPx(12.5), lineHeight: 1.6 }}>{d.data.sealed.map((x) => <li>{x.label}</li>)}</ul></div>
          <div><b style={{ fontSize: textPx(12.5) }}>Not encrypted</b><ul style={{ margin: "var(--sp-1) 0 0", paddingLeft: 18, fontSize: textPx(12.5), lineHeight: 1.6 }}>{d.data.visible.map((x) => <li>{x}</li>)}</ul></div>
        </div>
      ) : d.error ? <ErrorNote error={d.error} /> : <Loading rows={2} />}
    </SettingGroup>
  );
}

function ExportSection() {
  const act = useAction();
  return (
    <SettingGroup id="export">
      <Setting id="export-data" title="Export my data" sub="Saves your notes, chats and other app data, history and activity as one file that is not encrypted."
        help="Keep the file as private as the data in it. To bring data back into Mini, make a backup instead."
        control={<Button onClick={async () => { const doc = await act.run(() => api.dpExport()); if (doc) downloadText(`mini-export-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(doc, null, 2), "application/json"); }} disabled={act.busy}>{act.busy ? "Preparing…" : "Export my data"}</Button>} />
      <ErrorNote error={act.error} />
    </SettingGroup>
  );
}
