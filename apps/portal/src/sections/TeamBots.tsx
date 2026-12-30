import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { BotAvatar, Button, Card, Field, IconButton, Pill, Range, Segmented, Select, Sheet, TextArea, botLook } from "@mini/kit";
import { BOT_HUES } from "@mini/types";
import * as api from "../portal";
import { mini } from "../host";
import { Async, confirmDialog, copyText, EmptyState, Failed, Note, Page, PageHead, run, SearchBox, toast, type Resource, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { Fold } from "../fold";
import { bare, fmtTime, plural } from "../util";
import { LIMITS, MODES, TEAM_BOT_IDENTITY, addToMyAgent, botAccessLine, blankBot, botDrawn, botInput, filterBots, formFromBot, modeLabel, newLookSeed, oneLine, openInAgent, validateBot, type BotForm, type FormLook } from "../bots";
import type { TeamBot, Workspace } from "../types";
import { Rows } from "../moves";

const MAX_CHIPS = 5;

export function TeamBots() {
  const s = useSession();
  return <ScopedTeamBots key={JSON.stringify([s.account, s.me.user.id, s.org.id, s.role])} s={s} />;
}

function ScopedTeamBots({ s }: { s: ReturnType<typeof useSession> }) {
  const org = bare(s.org.id);
  const [lifetime] = useState(() => new AbortController());
  useLayoutEffect(() => () => lifetime.abort(), [lifetime]);
  const res = useResource(() => api.teamBots(org), [org]);
  const wsRes = useResource<Workspace[]>(() => api.workspaces(org, s.account), [s.account, org]);
  const [q, setQ] = useState("");
  const deleted = useRef(new Set<string>());
  const [, redraw] = useState(0);
  const [editing, setEditing] = useState<{ bot: TeamBot | null } | null>(null);
  const workspaces = wsRes.data ?? [];
  const wsName = (id: string | null) => (id ? workspaces.find((w) => w.id === id)?.name ?? "A workspace" : "Whole organisation");
  const access = (b: TeamBot) => botAccessLine(b, b.workspaceId ? wsName(b.workspaceId) : null, s.org.name);

  /** Resolves with the bot's chat in the agent when it was added (the card then offers "Open in Agent"). */
  const add = async (bot: TeamBot): Promise<{ conversationId?: string } | undefined> => {
    if (deleted.current.has(bot.id)) return;
    const r = await addToMyAgent(bot, (action, input) => mini.invokeOrWait(action, input, { onPending: () => toast("Your agent is waiting for you to approve adding this bot.") }) as any);
    if (r.ok) { toast(r.message); return { conversationId: r.conversationId }; }
    // The agent could not take it: hand the blueprint over as text so the member is never stuck.
    const copied = r.reason === "unavailable" ? await copyText(r.fallback) : false;
    toast(r.reason === "unavailable" && !copied ? "Your agent is not available here, and the blueprint could not be copied." : r.message, "error");
    return undefined;
  };
  const remove = async (bot: TeamBot) => {
    const { signal } = lifetime;
    const active = () => !signal.aborted && api.getAccount() === s.account && !deleted.current.has(bot.id);
    if (!active()) return;
    const confirmed = await confirmDialog({ signal, title: `Delete “${bot.name}”?`, body: "It disappears for everyone. Agents that already added it keep their own copy.", confirmLabel: "Delete bot" });
    if (!confirmed || !active()) return;
    await run({ done: "Bot deleted", signal }, async () => {
      await api.deleteBot(org, bot.id);
      if (active()) {
        // The exact delete succeeded. Do not let a lagging list restore its old card or actions.
        deleted.current.add(bot.id);
        redraw(n => n + 1);
      }
    }, res.reload);
  };

  return (
    <Page>
      <Async res={res} rows={5}>
        {({ bots: listed, canPublish }) => {
          const bots = listed.filter(bot => !deleted.current.has(bot.id));
          const shown = filterBots(bots, q);
          return (
            <>
              <PageHead icon="zap" title="Team bots" sub="Ready-made agent roles your organisation publishes. Add one to your own agent in a click."
                right={canPublish && bots.length > 0 ? <Button kind="primary" icon="plus" onClick={() => setEditing({ bot: null })}>New team bot</Button> : undefined} />
              {!canPublish && <Note icon="lock">Developers, admins and owners publish team bots.</Note>}
              {bots.length > 0 && <div class="portal-toolbar"><SearchBox value={q} onInput={setQ} placeholder="Search bots" page /></div>}
              {bots.length === 0 ? (
                <EmptyState icon="zap" title="No team bots yet" sub={canPublish ? "Publish a role your team keeps repeating: a release manager, a triager, a weekly summariser." : "When someone publishes a bot for your team it appears here."}
                  action={canPublish ? <Button kind="primary" onClick={() => setEditing({ bot: null })}>New team bot</Button> : undefined} />
              ) : shown.length === 0 ? (
                <EmptyState icon="search" title="No bots match" sub={`Nothing matches “${q}”.`} action={<Button onClick={() => setQ("")}>Show all bots</Button>} />
              ) : (<>
                {q.trim() !== "" && <p class="muted" role="status" style={{ margin: "0 0 var(--sp-2)", fontSize: "var(--fs-sm)" }}><span class="num">{shown.length}</span> of {plural(bots.length, "bot")}</p>}
                <Rows keys={shown.map((b) => b.id)} rows=":scope > li > .card" class="portal-cards" style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Team bots">
                  {shown.map((b) => <li key={b.id} style={{ display: "contents" }}><BotCard bot={b} scope={wsName(b.workspaceId)} access={access(b)} onAdd={() => add(b)} onEdit={() => { if (!deleted.current.has(b.id)) setEditing({ bot: b }); }} onDelete={() => remove(b)} /></li>)}
                </Rows>
              </>)}
              {editing && <BotSheet org={org} bot={editing.bot} workspaces={workspaces} roster={{ ...wsRes, account: s.account }} onClose={() => setEditing(null)} onSaved={async () => { setEditing((current) => current === editing ? null : current); await res.reload(); }} />}
            </>
          );
        }}
      </Async>
    </Page>
  );
}

export function BotCard({ bot, scope, access, onAdd, onEdit, onDelete }: { bot: TeamBot; scope: string; access?: string; onAdd: () => Promise<{ conversationId?: string } | undefined>; onEdit: () => void; onDelete: () => void }) {
  const [busy, wrap] = useBusy();
  const adding = useRef(false);
  // Set once this card's bot was added to the member's agent: the chat to open (`''` when the agent did not say which).
  const [added, setAdded] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const extra = bot.allowedActions.length - MAX_CHIPS;
  const add = () => {
    if (adding.current) return;
    adding.current = true;
    return wrap(async () => {
      try {
        const r = await onAdd();
        if (r) setAdded(r.conversationId ?? "");
      } finally {
        adding.current = false;
      }
    });
  };
  return (
    <Card style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)", height: "100%", boxSizing: "border-box" }}>
      <div class="pt-bothead">
        <BotAvatar {...botDrawn(bot)} size="lg" />
        <h3 style={{ margin: 0, fontSize: "var(--fs-title)", fontWeight: "var(--fw-semibold)", overflowWrap: "anywhere" }}>{bot.name}</h3>
        {bot.canEdit && <span class="pt-bothead-acts">
          <IconButton icon="edit" label={`Edit ${bot.name}`} onClick={onEdit} />
          <IconButton icon="trash" label={`Delete ${bot.name}`} onClick={onDelete} />
        </span>}
        <div class="pt-bothead-words">
          <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{bot.role}</div>
          {bot.tagline && <div class="portal-tagline" style={{ fontSize: "var(--pt-fs-sm)", overflowWrap: "anywhere" }}>{bot.tagline}</div>}
          {access && <div class="muted" data-testid="bot-access" style={{ fontSize: "var(--fs-meta)", marginTop: "var(--sp-05)", overflowWrap: "anywhere" }}>{access}</div>}
        </div>
      </div>
      <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
        {access && <Pill kind="ok">You can use</Pill>}
        <Pill kind={bot.defaultMode === "read" ? "neutral" : "agent"} icon={bot.defaultMode === "read" ? "eye" : "hand"}>{modeLabel(bot.defaultMode)}</Pill>
        {(bot.scheduleHint || bot.recommendedModel) && <span hidden={!open} style={{ display: open ? "contents" : undefined }}>
          {bot.scheduleHint && <Pill icon="clock">{bot.scheduleHint}</Pill>}
          {bot.recommendedModel && <Pill icon="cpu"><span class="mono">{bot.recommendedModel}</span></Pill>}
        </span>}
        <Pill icon={bot.workspaceId ? "layers" : "org"}>{scope}</Pill>
      </div>
      <Button class="pt-flush" size="sm" kind="ghost" style={{ alignSelf: "flex-start" }} expanded={open}
        label={`${open ? "Hide details for" : "Show details for"} ${bot.name}`} onClick={() => setOpen(!open)}>
        {open ? "Hide details" : "Show details"}
      </Button>
      <div class="muted" style={{ fontSize: "var(--pt-fs-sm)", lineHeight: "var(--lh)", whiteSpace: "pre-wrap", overflowWrap: "anywhere",
        ...(open ? {} : { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 3, overflow: "hidden" }) }}>
        <span class="sr-only">Instructions: </span>{bot.instructions}
      </div>
      {bot.allowedActions.length > 0 && (
        <div class="portal-chips" aria-label="Allowed actions">
          {(open ? bot.allowedActions : bot.allowedActions.slice(0, MAX_CHIPS)).map((a) => <span key={a} class="portal-chip">{a}</span>)}
          {!open && extra > 0 && <span class="portal-chip">+{extra}</span>}
        </div>
      )}
      <div style={{ flex: 1 }} />
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <span class="muted" style={{ fontSize: "var(--pt-fs-sm)", flex: 1, minWidth: 0 }}>{bot.createdByUser?.name ? `By ${bot.createdByUser.name} · ` : ""}{fmtTime(bot.updatedAt)}</span>
        <Button icon="plus" disabled={busy} label={`Add ${bot.name} to my agent`} onClick={add}>Add to my agent</Button>
      </div>
      {added !== null && (
        <div role="status" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <span class="muted" style={{ fontSize: "var(--pt-fs-sm)", flex: 1, minWidth: 0 }}>Added to your agent.</span>
          {added && <Button icon="agent" label={`Open ${bot.name} in Agent`} onClick={() => { if (!openInAgent(added, (o) => mini.ui.openView(o))) toast("Open the Agent app to find your new bot.", "error"); }}>Open in Agent</Button>}
        </div>
      )}
    </Card>
  );
}

export function BotSheet({ org, bot, workspaces, roster, onClose, onSaved }: {
  org: string; bot: TeamBot | null; workspaces: Workspace[];
  roster?: Pick<Resource<Workspace[]>, "loading" | "error" | "reload"> & { account: string };
  onClose: () => void; onSaved: () => Promise<void>;
}) {
  const [f, setF] = useState<BotForm>(() => (bot ? formFromBot(bot) : blankBot()));
  const initial = useRef(f);
  const latest = useRef(f);
  const [closeBlocked, setCloseBlocked] = useState(false);
  const [show, setShow] = useState(false);
  const [busy, wrap] = useBusy();
  const closed = useRef(false);
  const saving = useRef(false);
  const checkingRoster = useRef(false);
  const rosterError = useRef(roster?.error);
  rosterError.current = roster?.error;
  const retryRoster = async () => {
    if (closed.current || saving.current || checkingRoster.current || !roster?.error || roster.loading ||
        rosterError.current !== roster.error || api.getAccount() !== roster.account) return;
    checkingRoster.current = true;
    try { await roster.reload(); } finally { checkingRoster.current = false; }
  };
  const workspaceChoices = workspaces.map(w => ({ value: w.id, label: w.name }));
  if (f.workspaceId && !workspaceChoices.some(w => w.value === f.workspaceId)) {
    workspaceChoices.unshift({ value: f.workspaceId, label: "Selected workspace (not listed)" });
  }
  useLayoutEffect(() => () => { closed.current = true; }, []);
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  };
  const incidentalClose = () => {
    if (!saving.current && JSON.stringify(latest.current) !== JSON.stringify(initial.current)) {
      setCloseBlocked(true);
      return;
    }
    close();
  };
  const errors = validateBot(f);
  const set = <K extends keyof BotForm>(k: K, v: BotForm[K]) => {
    latest.current = { ...latest.current, [k]: v };
    setF(latest.current);
  };
  const e = (k: keyof typeof errors) => (show ? errors[k] : undefined);
  const hint = (k: keyof typeof errors, text: string) => (e(k) ? <span role="alert" style={{ color: "var(--danger-ink)" }}>{e(k)}</span> : text);

  const save = () => {
    if (closed.current || saving.current) return;
    const draft = latest.current;
    setShow(true);
    if (Object.keys(validateBot(draft)).length) return;
    saving.current = true;
    return wrap(async () => {
      try {
        const ok = await run({ done: bot ? "Bot saved" : "Bot published" }, () => (bot ? api.patchBot(org, bot.id, botInput(draft, bot)) : api.createBot(org, botInput(draft))));
        if (ok) await onSaved();
      } finally {
        saving.current = false;
      }
    });
  };

  return (
    <Sheet title={bot ? "Edit team bot" : "New team bot"} sub={bot ? bot.name : "Published to everyone in the organisation, or one workspace."} width={460} onClose={incidentalClose}
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" disabled={busy} onClick={save}>{bot ? "Save bot" : "Publish bot"}</Button></>}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
        {closeBlocked && <p role="status">Unsaved team bot changes. Keep editing or use Cancel to discard them.</p>}
        <Field label="Name" required value={f.name} autoFocus onInput={(v) => set("name", v)} error={e("name")} hint={hint("name", "Shown on the card and as the bot's title in the agent.")} />
        <Field label="Role" required value={f.role} placeholder="Release manager" onInput={(v) => set("role", v)} error={e("role")} hint={hint("role", "One line on what it is for.")} />
        <Field label="Tagline" value={f.tagline} placeholder="One line under the name" onInput={(v) => set("tagline", oneLine(v).slice(0, TEAM_BOT_IDENTITY.tagline))} error={e("tagline")} hint={`${f.tagline.length} / ${TEAM_BOT_IDENTITY.tagline}`} />
        <LookControl look={f.look} fallbackSeed={bot?.id ?? "new"} onChange={(l) => set("look", l)} error={e("glyph")} />
        <div>
          <TextArea label="Instructions" required invalid={!!e("instructions")} describedBy="teambot-instructions-e" rows={7} value={f.instructions} onInput={(v) => set("instructions", v)} placeholder="Every morning, read the Engineering board and post a summary of what moved…" />
          <div id="teambot-instructions-e" class="hint" style={{ color: e("instructions") ? "var(--danger-ink)" : undefined }} role={e("instructions") ? "alert" : undefined}>{e("instructions") ?? `${f.instructions.trim().length} / ${LIMITS.instructions}`}</div>
        </div>
        <div>
          <Segmented<BotForm["mode"]> kind="choice" label="How it acts by default" value={f.mode} onChange={(v) => set("mode", v)} items={MODES.map((m) => ({ value: m.value, label: m.label }))} />
          <div class="hint">{MODES.find((m) => m.value === f.mode)?.sub} Members can change this in their agent.</div>
        </div>
        {/* Most bots need none of these: they open by themselves when the bot already uses one or one needs fixing. */}
        <Fold id="teambot-sheet-more" title="More options" sub="Model, schedule and allowed actions"
          autoOpen={!!(initial.current.model || initial.current.schedule || initial.current.actions || e("model") || e("schedule") || e("actions"))}>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
            <Field label="Recommended model (optional)" mono value={f.model} placeholder="Leave empty to use the member's choice" onInput={(v) => set("model", v)} error={e("model")} hint={hint("model", "A suggestion; the member's agent may use another.")} />
            <Field label="Schedule hint (optional)" value={f.schedule} placeholder="Every weekday at 9:00" onInput={(v) => set("schedule", v)} error={e("schedule")} hint={hint("schedule", "Text only. The member sets up the schedule in their agent.")} />
            <div>
              <TextArea label="Allowed actions (optional, one per line)" invalid={!!e("actions")} describedBy="teambot-actions-e" rows={4} mono value={f.actions} onInput={(v) => set("actions", v)} placeholder="One action per line" />
              <div id="teambot-actions-e" class="hint" style={{ color: e("actions") ? "var(--danger-ink)" : undefined }} role={e("actions") ? "alert" : undefined}>{e("actions") ?? "The bot may only use these actions. Empty leaves it to the member's agent rules."}</div>
            </div>
          </div>
        </Fold>
        <div>
          {roster?.loading && <p role="status">Checking workspaces…</p>}
          {roster?.error && <Failed error="Could not check workspaces."><Button size="sm" disabled={busy || roster.loading} onClick={() => void retryRoster()}>Retry workspaces</Button></Failed>}
          <Select label="Available to" value={f.workspaceId} options={[{ value: "", label: "Whole organisation" }, ...workspaceChoices]}
            onChange={(v) => set("workspaceId", v)} hint="A workspace bot is shown only to people who can see that workspace." />
        </div>
      </div>
    </Sheet>
  );
}

/** Picks a team bot's face: a live preview, a new seed, a colour, one mark, or back to the default face. */
function LookControl({ look, fallbackSeed, onChange, error }: { look: FormLook; fallbackSeed: string; onChange: (l: FormLook) => void; error?: string | undefined }) {
  const id = useId();
  const seed = look?.seed ?? fallbackSeed;
  const hue = look?.hue ?? botLook(seed).hue;
  const change = (patch: Partial<NonNullable<FormLook>>) => onChange({ seed, ...look, ...patch });
  const row = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } as const;
  return (
    <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      <legend class="lbl" style={{ padding: 0 }}>Face</legend>
      <div style={row}>
        <BotAvatar seed={seed} {...(look?.hue !== undefined ? { hue: look.hue } : {})} {...(look?.glyph ? { glyph: look.glyph } : {})} size="lg" />
        <Button size="sm" icon="refresh" onClick={() => onChange({ seed: newLookSeed(), ...(look?.glyph ? { glyph: look.glyph } : {}) })}>Shuffle</Button>
        <Button size="sm" disabled={!look} onClick={() => onChange(null)}>Use the default face</Button>
      </div>
      <div style={row}>
        <Range label="Colour" width="100%" min={0} max={BOT_HUES - 1} step={1} value={hue} showValue={false} onInput={(v) => change({ hue: v })} />
      </div>
      <div>
        <label class="lbl" for={`${id}-glyph`}>Mark</label>
        <input id={`${id}-glyph`} class="inp" style={{ width: 150 }} value={look?.glyph ?? ""} placeholder="A letter or emoji" aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-glyph-e` : undefined}
          onInput={(ev) => { const g = ev.currentTarget.value; if (g.trim()) change({ glyph: g }); else onChange(look ? { seed: look.seed, ...(look.hue !== undefined ? { hue: look.hue } : {}) } : null); }} />
      </div>
      {error && <div id={`${id}-glyph-e`} class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}
      {!look && <div class="hint">Drawn from the bot itself until you pick a face.</div>}
    </fieldset>
  );
}
