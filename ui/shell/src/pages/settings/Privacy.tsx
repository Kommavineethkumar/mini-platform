// Settings, Privacy and data (D7, D13): what protects your data and how well, the recovery key, passphrase,
// lock and auto-lock, backup and restore, who may receive private content, how long things are kept, what is sealed,
// export and Delete Browsing Data, and today's data receipt (PrivacyReceipt.tsx).
import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Pill, ProgressLine, Segmented, Select, Checkbox } from "@mini/kit";
import { api, type DataProtectionStatus, type RecoveryDoc, type RetentionClass } from "../../api/client";
import { clearBrowsingHistory } from "../../state/historyCleared";
import { labRecall } from "../../state/labs";
import { protection } from "../../state/lock";
import { BROWSED_CLEAR_NOTE, browsedClearedLine } from "../../state/recallBrowsingCleared";
import { useAction, useLoad } from "../common/hooks";
import { ConfirmDialog, ErrorState, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { LockedPanel, PassphraseSetup, RecoveryKeyBox, downloadText } from "../onboarding/Recovery";
import { passphraseProblem } from "../onboarding/recoveryModel";
import { MoreOptions, SectionHead, Setting, SettingGroup } from "./SettingsUi";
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
import { AGENT_STORAGE_NOT_DELETED, CLEAR_AGENT_STORAGE, CLEAR_KINDS, CLEAR_NOT_COVERED, CLEAR_RANGES, CLEAR_WHO, type ClearRange, type ClearWho, agentStorageOffered, clearBody, clearQuestion, clearScope, clearWarning, clearedLine, keepLabel, keepOptions, levelNote, noKeychain, unlockText, shorterLine } from "./privacyModel";

type Release = "ask" | "allow" | "deny";
const RELEASE: { key: "cli" | "mcp" | "integration"; title: string; sub: string }[] = [
  { key: "cli", title: "Scripts on this computer", sub: "The mini command and scripts that use it" },
  { key: "mcp", title: "Other AI assistants", sub: "Claude Code, Cursor and other connected agents (MCP)" },
  { key: "integration", title: "Other apps", sub: "One app reading another app's private content" },
];
const CLASSES: { id: RetentionClass; title: string; sub: string }[] = [
  { id: "transcripts", title: "Chats, terminal text and voice transcripts", sub: "Counted from the last activity in a conversation." },
  { id: "audit", title: "Activity and request details", sub: "What Mini and its apps did, and what they asked for." },
  { id: "history", title: "Browsing history", sub: "The pages you and the agent visited." },
];
const SOURCE: Record<string, string> = { org_max: "Your organisation limits this.", org_hold: "Your organisation keeps this for at least this long." };

export function Privacy(props: PageProps) {
  const st = useLoad(() => api.dpStatus(), []);
  const s = st.data;
  // The passphrase was chosen here just now: its recovery key is the next step, as the words over the field promise.
  const [justSet, setJustSet] = useState(false);
  // Locked or opened somewhere else (the lock screen over this page, the command bar): read again, or this page would go on
  // saying that Mini is locked, with a way to erase the data beside it.
  const elsewhere = protection.value?.state;
  useEffect(() => { if (elsewhere && s && s.state !== elsewhere) void st.reload(); }, [elsewhere, s?.state]);
  return (
    <>
      <SectionHead title="Privacy and data" sub="Encrypted on this computer. Only Mini can open it." />
      {st.error && !s ? <ErrorState error={st.error} cause={st.cause} onRetry={st.reload} title="Mini cannot read its protection status" safe="Nothing about how your data is protected was changed." />
        : !s ? <Loading rows={4} />
        : s.state === "needs_setup" ? <SettingGroup id="passphrase-setup" title="Choose a passphrase"><div style={{ padding: "var(--sp-2) 0 var(--sp-35)" }}><PassphraseSetup why={s.why} onDone={() => { setJustSet(true); void st.reload(); }} /></div></SettingGroup>
        : s.state === "locked" ? <SettingGroup id="locked" title="Locked"><div style={{ padding: "var(--sp-2) 0 var(--sp-35)" }}><LockedPanel st={s} onUnlocked={() => void st.reload()} /></div></SettingGroup>
        : <Ready s={s} reload={() => void st.reload()} navigate={props.navigate} keyNext={justSet} keyShown={() => setJustSet(false)} />}
      {/* Said once, under whatever has to be done first; once Mini is open it is among the rest (Ready). */}
      {s?.state !== "ready" && <DataLocationLink navigate={props.navigate} />}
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

function Ready({ s, reload, navigate, keyNext, keyShown }: { s: DataProtectionStatus; reload: () => void; navigate?: PageProps["navigate"]; /** Show the recovery key at once, and only once. */ keyNext?: boolean; keyShown?: () => void }) {
  const protection = [<Status key="status" s={s} />, <RecoverySection key="recovery" s={s} reload={reload} showNow={keyNext} onShown={keyShown} />];
  const usual = [
    <LockSection key="lock" s={s} reload={reload} />,
    <BackupSection key="backup" />,
    <RetentionSection key="retention" />,
    <SettingGroup key="clear" id="clear-history" title="Delete browsing data"><ClearHistory /></SettingGroup>,
  ];
  // What people come for is first: the lock, a backup, what is kept, deleting. A protection that needs something done goes before it. Keyed,
  // so a card that moves (the recovery key was just saved) keeps what it is showing.
  return (
    <>
      {needsCare(s) ? [...protection, ...usual] : [...usual, ...protection]}
      <TeamSection />
      {/* Simple first (docs/dev/SIMPLE_FIRST.md): what a person looks up now and then, then the rows most people never change.
          Search and links open these on their own (focusSetting opens a closed disclosure around the row it finds). */}
      <MoreOptions name="privacy-kept" groups summary="See what Mini keeps and what apps can reach">
        <DataLocationLink navigate={navigate} />
        <ReceiptSection />
        <TouchSection navigate={navigate} />
        <RecallSection />
        <TapeSection />
        <JournalSection />
      </MoreOptions>
      <MoreOptions name="privacy-more" groups summary="More privacy options">
        <PassphraseSection s={s} reload={reload} />
        <GlanceSection />
        <WidgetsSection />
        <ReleaseSection />
        <ClipboardSection />
        <SealedSection />
        <ExportSection />
      </MoreOptions>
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
          <div style={{ fontSize: "var(--fs-sm)", marginBottom: "var(--sp-1)" }}>{m.running ? "Encrypting existing data…" : "Encrypting existing data is paused."} {m.state ? `${m.state.sealed} of ${m.state.total} values` : ""}</div>
          <ProgressLine value={m.state?.fraction ?? 0} />
        </div>
      ) : m.needed ? <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "0 0 var(--sp-3)" }}>{m.unsealed} older values are not encrypted yet. They are encrypted once you have saved your recovery key.</div> : null}
    </SettingGroup>
  );
}

function RecoverySection({ s, reload, showNow, onShown }: { s: DataProtectionStatus; reload: () => void; showNow?: boolean; onShown?: () => void }) {
  // The first key was made and nobody has said that it is saved: until Mini closes it can still be shown, so saving that one is the
  // step, not making another. The first-run setup shows it too; this is for whoever skipped that, or chose the passphrase here.
  const waiting = !!s.recoveryPending && !s.recovery?.acknowledged;
  const [confirm, setConfirm] = useState(false);
  const [first, setFirst] = useState(false);
  const [doc, setDoc] = useState<RecoveryDoc | undefined>();
  const [saved, setSaved] = useState(false);
  const act = useAction();
  const show = async () => {
    const r = await act.run(() => api.dpRecoveryKey());
    if (r?.recovery) { setDoc(r.recovery); setFirst(true); setSaved(false); }
    else if (r) reload(); // it was saved or replaced in another window
  };
  useEffect(() => { if (showNow && waiting) { onShown?.(); void show(); } }, []);
  const regen = async () => { const r = await act.run(() => api.dpRegenerate(true)); if (r) { setDoc(r.recovery); setFirst(false); setConfirm(false); setSaved(false); } };
  const done = async () => { await act.run(() => api.dpAcknowledge()); setDoc(undefined); reload(); };
  return (
    <SettingGroup id="recovery">
      <Setting id="recovery-key" title="Recovery key" sub={s.recovery?.acknowledged ? "Saved. It opens your data if this computer can't." : waiting ? "Not saved yet. It opens your data if this computer can't." : "Not confirmed as saved yet."}
        help={`Make a new key if you think the old one leaked: the old key stops working.${s.recovery?.fingerprint ? ` Your key now has the key check ${s.recovery.fingerprint}, which is also on its sheet.` : ""}`}
        control={waiting ? <Button kind="primary" disabled={act.busy} onClick={() => void show()}>Save recovery key</Button> : <Button onClick={() => setConfirm(true)}>Make a new recovery key</Button>} />
      {waiting && !doc && <ErrorNote error={act.error} />}
      {confirm && <ConfirmDialog title="Make a new recovery key?" sub="The old key stops working at once." confirm="Make new key" busy={act.busy} error={act.error} onConfirm={() => void regen()} onClose={() => setConfirm(false)}>
        <div style={{ fontSize: "var(--fs-body)", lineHeight: "var(--lh)" }}>Mini will show the new key once. Save it before you close the window. Encrypting everything again runs in the background and can take a minute.</div>
      </ConfirmDialog>}
      {doc && (
        // A new key has no onClose on purpose: Done (after "I saved my recovery key") is the only way out, so there is no Close button,
        // the scrim does nothing and Escape is not taken. A Close that did nothing would be a control that lies. The first key can be
        // shown again until Mini closes, so that one can wait.
        <Dialog title={first ? "Your recovery key" : "Your new recovery key"} sub={first ? "Keep it somewhere safe, like a password manager or a printed sheet." : "Save it now. Mini cannot show it again."} width={560}
          onClose={first ? () => setDoc(undefined) : undefined}
          footer={<>{first && <Button onClick={() => setDoc(undefined)}>Later</Button>}<Button kind="primary" disabled={!saved || act.busy} onClick={() => void done()}>Done</Button></>}>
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
          <div style={{ display: "flex", gap: "var(--sp-2)" }}><Button kind="primary" disabled={act.busy || !!passphraseProblem(p, p2)} onClick={() => void save()}>{act.busy ? "Working…" : "Save passphrase"}</Button><Button kind="ghost" onClick={() => { setOpen(false); setP(""); setP2(""); act.setError(undefined); }}>Cancel</Button></div>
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

/** Times picked and not saved. They wait here while the person looks at another page of Settings, so a look elsewhere loses nothing. */
const retentionPicks = signal<Partial<Record<RetentionClass, number>>>({});

function RetentionSection() {
  const r = useLoad(() => api.dpRetention(), []);
  const draft = retentionPicks.value, setDraft = (d: Partial<Record<RetentionClass, number>>) => { retentionPicks.value = d; };
  const act = useAction();
  const d = r.data;
  if (!d) return <SettingGroup id="retention" title="How long Mini keeps things">{r.error ? <ErrorNote error={r.error} /> : <Loading rows={2} />}</SettingGroup>;
  const shown = (c: RetentionClass) => draft[c] ?? d.classes[c].personDays;
  const changed = CLASSES.filter((c) => shown(c.id) !== d.classes[c.id].personDays);
  const shorter = shorterLine(CLASSES.map((c) => ({ id: c.id, what: c.title.charAt(0).toLowerCase() + c.title.slice(1), pick: shown(c.id), now: d.classes[c.id] })), d.preview.answered === "keep");
  const save = async () => {
    const body: Partial<Record<RetentionClass, number>> = {};
    for (const c of changed) body[c.id] = shown(c.id);
    const v = await act.run(() => api.dpSaveRetention(body));
    if (v) { r.set(v); setDraft({}); }
  };
  return (
    <SettingGroup id="retention" title="How long Mini keeps things" sub="Anything older is deleted once a day.">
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
          <Setting id={`retention-${c.id}`} title={c.title}
            sub={SOURCE[info.source] || info.days !== info.personDays || changed.includes(c) ? `Now: ${keepLabel(info.days)}.${SOURCE[info.source] ? ` ${SOURCE[info.source]}` : ""}` : c.sub}
            control={<Select<string> ariaLabel={`Keep ${c.title.charAt(0).toLowerCase()}${c.title.slice(1)}`} width={220} value={String(shown(c.id))}
              options={keepOptions(info.personDays).map((n) => ({ value: String(n), label: keepLabel(n) }))} onChange={(v) => setDraft({ ...draft, [c.id]: Number(v) })} />} />
        );
      })}
      <ErrorNote error={act.error} />
      <div role="status" class="muted" data-testid="retention-shorter" style={{ fontSize: "var(--fs-sm)" }}>{shorter && <div style={{ padding: "0 0 var(--sp-2)" }}>{shorter}</div>}</div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-2)", padding: "var(--sp-1) 0 var(--sp-3)" }}>
        <Button kind="primary" disabled={!changed.length || act.busy} onClick={() => void save()}>{act.busy ? "Saving…" : "Save"}</Button>
        {changed.length > 0 && <Button disabled={act.busy} onClick={() => setDraft({})}>Cancel</Button>}
        <span role="status" class="muted" style={{ fontSize: "var(--fs-sm)" }}>{changed.length > 0 ? "Not saved yet." : ""}</span>
      </div>
    </SettingGroup>
  );
}

/**
 * Delete browsing data (SET-23): the time range and the button that deletes, then whose visits and what it covers under More choices. Only what the host's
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
      {/* The range comes first: it is chosen before the button that acts on it. The agent-only clear has no range. */}
      {who === "everyone" && (
        <Setting id="delete-history-range" title="Time range" sub="How far back to delete."
          control={<Segmented kind="choice" label="Time range" items={CLEAR_RANGES.map(({ value, label }) => ({ value, label }))} value={range} onChange={setRange} />} />
      )}
      {/* The row beside the button always says what it would delete, so a choice made under More choices is never out of sight. */}
      <Setting id="delete-history" title="Delete browsing data" sub={clearScope(who, dropStorage)}
        control={<Button kind="danger" onClick={() => setOpen(true)}>Delete history</Button>} />
      {done !== undefined && <div role="status" data-cleared="" style={{ fontSize: "var(--fs-sm)", padding: "0 0 var(--sp-2)" }}>{clearedLine(done.visits, done.sites)}{done.storageMissing ? ` ${AGENT_STORAGE_NOT_DELETED}` : ""}{recall && pages > 0 ? ` ${browsedClearedLine(pages)}` : ""}</div>}
      <MoreOptions name="clear-more" summary="More choices" open={who !== "everyone" || dropStorage}>
        <Setting id="delete-history-who" title="Whose visits" sub={who === "agent" ? "Every page the agent opened, from any time." : "Your visits and the agent's."}
          control={<Segmented<ClearWho> kind="choice" label="Whose visits" items={CLEAR_WHO} value={who} onChange={setWho} />} />
        <Setting id="delete-history-kinds" title="What is deleted" sub={CLEAR_KINDS} help={recall && who === "everyone" ? `${CLEAR_NOT_COVERED} ${BROWSED_CLEAR_NOTE}` : CLEAR_NOT_COVERED} />
        {offerStorage && (
          <Setting id="delete-history-agent-storage" title={CLEAR_AGENT_STORAGE.title} sub={CLEAR_AGENT_STORAGE.sub}
            control={<Checkbox checked={withStorage} onChange={setWithStorage} label={CLEAR_AGENT_STORAGE.label} />} />
        )}
      </MoreOptions>
      {open && <ConfirmDialog title={clearQuestion(range, who, dropStorage)} sub={clearWarning(who, dropStorage)} confirm="Delete history" danger busy={act.busy} error={act.error}
        onConfirm={async () => { const r = await act.run(() => clearBrowsingHistory(clearBody(range, who, Date.now(), dropStorage))); if (r) { setDone({ visits: r.cleared, sites: r.agentStorage, ...(dropStorage && r.agentStorage === undefined ? { storageMissing: true } : {}) }); setPages(r.layoutPages ?? 0); setOpen(false); } }} onClose={() => setOpen(false)} />}
    </>
  );
}

function SealedSection() {
  const d = useLoad(() => api.dpSealed(), []);
  return (
    <SettingGroup id="sealed" title="What is encrypted" sub="Encrypted on disk and opened only inside Mini.">
      {d.data ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: "var(--sp-4)", padding: "var(--sp-2) 0 var(--sp-35)" }}>
          <div><b style={{ fontSize: "var(--fs-sm)", fontWeight: "var(--fw-semibold)" }}>Encrypted</b><ul style={{ margin: "var(--sp-1) 0 0", paddingLeft: 18, fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" }}>{d.data.sealed.map((x) => <li>{x.label}</li>)}</ul></div>
          <div><b style={{ fontSize: "var(--fs-sm)", fontWeight: "var(--fw-semibold)" }}>Not encrypted</b><ul style={{ margin: "var(--sp-1) 0 0", paddingLeft: 18, fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" }}>{d.data.visible.map((x) => <li>{x}</li>)}</ul></div>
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
