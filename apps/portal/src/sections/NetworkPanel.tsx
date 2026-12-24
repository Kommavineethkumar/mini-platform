// The docked detail panel of the People network: one bot (score card, who it works with, what it works on, recent
// work, badges) or one person (who they report to, their reports and bots). Read-only; the actions hand back to People.
import type { ComponentChildren, JSX } from "preact";
import { BotAvatar, Button, Icon, IconButton, Pill } from "@mini/kit";
import { ROLE_LABEL } from "../perms";
import { fmtDate, plural } from "../util";
import { botSeed } from "../bots";
import { TIER_LABEL, isWorking, orbGradient, relTime, tierColorVar } from "../network";
import type { NetBot, NetPerson, NetScore, NetTier, NetworkData, Selection } from "../network";

const S = {
  panel: { width: 400, flex: "none", display: "flex", flexDirection: "column", minHeight: 0, background: "var(--raised)", borderLeft: "1px solid var(--hair)" },
  head: { display: "flex", alignItems: "center", gap: 8, padding: "10px 12px 10px 16px", borderBottom: "1px solid var(--hair)", color: "var(--muted)", fontSize: "var(--pt-fs-sm)" },
  body: { flex: 1, minHeight: 0, overflowY: "auto", padding: "16px 16px 24px", display: "flex", flexDirection: "column", gap: 18 },
  hero: { display: "flex", flexDirection: "column", gap: 8 },
  name: { fontSize: "var(--pt-fs-title)", fontWeight: "var(--fw-semibold)", color: "var(--ink)", letterSpacing: "var(--track-title)", lineHeight: "var(--lh-tight)" },
  meta: { fontSize: "var(--pt-fs-sm)", color: "var(--muted)" },
  row: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" },
  card: { border: "1px solid var(--hair)", borderRadius: 10, padding: 14, display: "flex", flexDirection: "column", gap: 8 },
  between: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 },
  bold: { fontWeight: "var(--fw-semibold)", color: "var(--ink)", fontSize: "var(--pt-fs-body)" },
  small: { fontSize: "var(--pt-fs-sm)", color: "var(--muted)", lineHeight: "var(--lh)" },
  track: { height: 4, borderRadius: 2, background: "var(--fill2)", overflow: "hidden" },
  divider: { height: 1, background: "var(--hair)", margin: "4px 0" },
  section: { display: "flex", flexDirection: "column", gap: 6 },
  h: { fontSize: "var(--fs-title)", fontWeight: "var(--fw-semibold)", color: "var(--ink)", margin: 0 },
  item: { display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 32, padding: "4px 6px", margin: "0 -6px", border: 0, borderRadius: 8, background: "none", color: "var(--ink)", font: "inherit", textAlign: "left" },
  list: { border: "1px solid var(--hair)", borderRadius: 10, overflow: "hidden" },
  listRow: { display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "9px 12px", border: 0, background: "none", color: "var(--ink)", font: "inherit", textAlign: "left" },
  kv: { display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 16, rowGap: 8, fontSize: "var(--pt-fs-sm)", fontVariantNumeric: "tabular-nums", alignItems: "center" },
  kvKey: { display: "flex", alignItems: "center", gap: 6, color: "var(--muted)" },
  grow: { flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
} satisfies Record<string, JSX.CSSProperties>;

/** The company-like ladder the score climbs (design doc, Scoring): rank, and the score that reaches it. */
export const RANKS: { rank: string; from: number }[] = [
  { rank: "Intern", from: 0 }, { rank: "Associate", from: 5 }, { rank: "Specialist", from: 15 }, { rank: "Senior", from: 30 },
  { rank: "Lead", from: 60 }, { rank: "Principal", from: 100 }, { rank: "Distinguished", from: 160 },
];

const STATE_PILL: Record<string, { label: string; kind: "ok" | "danger" | "progress" | "warn" | "neutral" }> = {
  done: { label: "Done", kind: "ok" }, failed: { label: "Failed", kind: "danger" }, running: { label: "Running", kind: "progress" },
  waiting: { label: "Waiting", kind: "warn" }, queued: { label: "Queued", kind: "neutral" },
};
const ACCEPTS: Record<string, string> = { owner: "Only its owner", team: "Its team", org: "Anyone in the organisation" };

/** "today", "yesterday" or how long ago, for the score card's bold line. */
export function workedWhen(at: number | null | undefined, now = Date.now()): string {
  if (!at) return "Has not worked yet";
  const day = (ms: number) => new Date(ms).toDateString();
  if (day(at) === day(now)) return "Last worked today";
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day(at) === yesterday.toDateString()) return "Last worked yesterday";
  return `Last worked ${relTime(at, now)}`;
}

/** The level line under the score: how far to the next rank, as words and as a 0–1 share of the step. */
export function levelProgress(score: Pick<NetScore, "value" | "level" | "rank" | "nextLevelAt">): { words: string; share: number } {
  const here = `Level ${score.level} ${score.rank}`;
  const next = RANKS[score.level];
  if (score.nextLevelAt == null || !next) return { words: `${here} · top level`, share: 1 };
  const from = RANKS[score.level - 1]?.from ?? 0;
  const left = Math.max(0, score.nextLevelAt - score.value);
  const step = score.nextLevelAt - from;
  return { words: `${here} · ${left.toFixed(1)} to ${next.rank}`, share: step > 0 ? Math.min(1, Math.max(0, (score.value - from) / step)) : 0 };
}

/** The bots this bot hands work to or takes it from, most handoffs first. */
export function worksWith(data: NetworkData, address: string): { bot: NetBot; handoffs: number }[] {
  const counts = new Map<string, number>();
  for (const l of data.links) {
    const other = l.from === address ? l.to : l.to === address ? l.from : null;
    if (other && other !== address) counts.set(other, (counts.get(other) ?? 0) + l.count90);
  }
  return [...counts]
    .map(([a, handoffs]) => ({ bot: data.bots.find((b) => b.address === a), handoffs }))
    .filter((x): x is { bot: NetBot; handoffs: number } => !!x.bot)
    .sort((a, b) => b.handoffs - a.handoffs || a.bot.name.localeCompare(b.bot.name));
}

function Orb({ id, size }: { id: string; size: number }) {
  return <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: "var(--r-round)", background: orbGradient(id) }} />;
}

function TierPill({ tier }: { tier: NetTier }) {
  return (
    <span class="chip" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
      <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: "var(--r-round)", background: tierColorVar(tier) }} />
      {TIER_LABEL[tier]}
    </span>
  );
}

function Section({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <section style={S.section}>
      <h3 style={S.h}>{title}</h3>
      {children}
    </section>
  );
}

function Pick({ onClick, label, children }: { onClick: () => void; label: string; children: ComponentChildren }) {
  return <button type="button" style={S.item} aria-label={label} onClick={onClick}>{children}</button>;
}

function PersonRow({ p, onSelect, meta }: { p: NetPerson; onSelect: (s: Selection) => void; meta?: ComponentChildren }) {
  return (
    <Pick label={`Open ${p.name}`} onClick={() => onSelect({ kind: "person", id: p.userId })}>
      <Orb id={p.userId} size={24} />
      <span style={S.grow}>{p.name}{p.title && <span style={{ color: "var(--muted)" }}> · {p.title}</span>}</span>
      {meta}
    </Pick>
  );
}

function BotRow({ b, onSelect, meta }: { b: NetBot; onSelect: (s: Selection) => void; meta?: ComponentChildren }) {
  return (
    <Pick label={`Open ${b.name}`} onClick={() => onSelect({ kind: "bot", id: b.address })}>
      <BotAvatar seed={botSeed(b)} state={isWorking(b) ? "working" : "idle"} size={24} />
      <span style={S.grow}>{b.name}{b.role && <span style={{ color: "var(--muted)" }}> · {b.role}</span>}</span>
      {meta}
    </Pick>
  );
}

function Details({ rows }: { rows: [icon: string, key: string, value: ComponentChildren][] }) {
  return (
    <div style={S.kv}>
      {rows.map(([icon, key, value]) => [
        <span key={`${key}-k`} style={S.kvKey}><Icon name={icon} size={14} />{key}</span>,
        <span key={`${key}-v`} style={{ minWidth: 0, overflowWrap: "anywhere" }}>{value}</span>,
      ])}
    </div>
  );
}

function ScoreCard({ bot }: { bot: NetBot }) {
  const { score, work } = bot;
  const level = levelProgress(score);
  return (
    <div style={S.card}>
      <div style={S.between}>
        <TierPill tier={score.tier} />
        <span style={S.meta}>Score {score.value.toFixed(1)} · Trust {score.trust}</span>
      </div>
      <div style={S.bold}>{workedWhen(work.lastActiveAt)} · {plural(work.done30, "task")} in the last 30 days</div>
      <div style={S.small}>{level.words}</div>
      <div style={S.track} role="progressbar" aria-label="Progress to the next level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level.share * 100)}>
        <div style={{ width: `${level.share * 100}%`, height: "100%", background: tierColorVar(score.tier) }} />
      </div>
      {score.parts.length > 0 && <div style={S.divider} />}
      {score.parts.map((p) => (
        <div key={p.label} style={{ ...S.between, fontSize: "var(--pt-fs-sm)" }}>
          <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)", minWidth: 0 }}>
            <Icon name={p.points < 0 ? "warn" : "check"} size={14} color={p.points < 0 ? "var(--danger-ink)" : "var(--muted)"} />
            <span style={S.grow}>{p.label}</span>
          </span>
          <span style={{ fontVariantNumeric: "tabular-nums", color: p.points < 0 ? "var(--danger-ink)" : "var(--ink)" }}>
            {p.points < 0 ? "−" : "+"}{fmtPoints(Math.abs(p.points))}
          </span>
        </div>
      ))}
      {score.explain && <p style={{ ...S.small, margin: "var(--sp-1) 0 0" }}>{score.explain}</p>}
    </div>
  );
}

const fmtPoints = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

type Props = {
  data: NetworkData;
  selected: Selection;
  onSelect: (s: Selection) => void;
  onClose: () => void;
  onChangeManager: (userId: string) => void;
  onOpenTask: (taskId: string) => void;
  onMessage?: (userId: string) => void;
  onAssign?: (target: { userId?: string; botAddress?: string; workspaceId?: string | null }) => void;
  onBotSettings?: (bot: NetBot) => void;
};

export function NetworkPanel(props: Props) {
  const { data, selected, onClose } = props;
  const bot = selected?.kind === "bot" ? data.bots.find((b) => b.address === selected.id) : undefined;
  const person = selected?.kind === "person" ? data.people.find((p) => p.userId === selected.id) : undefined;
  if (!bot && !person) return null;
  const title = bot ? bot.name : person!.name;
  return (
    <aside
      style={S.panel}
      aria-label={`${title}, details`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}
    >
      <div style={S.head}>
        <Icon name={bot ? "agent" : "user"} size={14} />
        <span style={S.grow}>{bot ? "Bot" : "Person"}</span>
        <IconButton icon="x" label="Close details" onClick={onClose} />
      </div>
      <div style={S.body}>{bot ? <BotDetail {...props} bot={bot} /> : <PersonDetail {...props} person={person!} />}</div>
    </aside>
  );
}

function BotDetail({ data, bot, onSelect, onOpenTask, onAssign, onBotSettings }: Props & { bot: NetBot }) {
  const owner = data.people.find((p) => p.userId === bot.ownerUserId);
  const peers = worksWith(data, bot.address);
  return (
    <>
      <div style={S.hero}>
        <BotAvatar seed={botSeed(bot)} state={isWorking(bot) ? "working" : "idle"} size="lg" />
        <div style={S.name}>{bot.name}</div>
        <div style={S.meta}>{[bot.role, bot.workspaceName].filter(Boolean).join(" · ") || "Bot"}</div>
        <div style={S.row}>
          <TierPill tier={bot.score.tier} />
          <span class="chip">{bot.score.rank}</span>
          {bot.work.running > 0 && <Pill kind="progress" dot>Working now</Pill>}
        </div>
        {(onAssign || onBotSettings) && (
          <div style={{ ...S.row, marginTop: "var(--sp-1)" }}>
            {onAssign && <Button size="sm" icon="plus" onClick={() => onAssign({ botAddress: bot.address, workspaceId: bot.workspaceId })}>Assign task</Button>}
            {onBotSettings && <Button size="sm" icon="gear" onClick={() => onBotSettings(bot)}>Bot settings</Button>}
          </div>
        )}
      </div>
      <ScoreCard bot={bot} />
      {owner && (
        <Section title="Owned by">
          <PersonRow p={owner} onSelect={onSelect} />
        </Section>
      )}
      {peers.length > 0 && (
        <Section title="Works with">
          {peers.slice(0, 6).map(({ bot: b, handoffs }, i) => (
            <BotRow key={b.address} b={b} onSelect={onSelect} meta={
              <span style={{ ...S.row, flex: "none", gap: "var(--sp-15)" }}>
                {i === 0 && <span class="chip">Closest</span>}
                <span style={S.meta}>{plural(handoffs, "handoff")}</span>
              </span>
            } />
          ))}
        </Section>
      )}
      {bot.worksOn.length > 0 && (
        <Section title="Works on">
          {bot.worksOn.map((w) => (
            <div key={`${w.kind}:${w.id}`} style={{ ...S.between, minHeight: 28, fontSize: "var(--pt-fs-sm)" }}>
              <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)", minWidth: 0 }}>
                <span style={{ color: "var(--muted)", width: 56, flex: "none" }}>{w.kind === "project" ? "Project" : "Team"}</span>
                <span class="chip" style={S.grow}>{w.name}</span>
              </span>
              <span style={S.meta}>{plural(w.count, "task")}</span>
            </div>
          ))}
        </Section>
      )}
      {bot.recent.length > 0 && (
        <Section title="Recent work">
          <div style={S.list}>
            {bot.recent.map((t, i) => {
              const st = STATE_PILL[t.state] ?? STATE_PILL.queued!;
              return (
                <button key={t.taskId} type="button" style={{ ...S.listRow, borderTop: i ? "1px solid var(--hair)" : 0 }} onClick={() => onOpenTask(t.taskId)}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ ...S.grow, display: "block", fontSize: "var(--pt-fs-sm)" }}>{t.title}</span>
                    <span style={S.small}>{fmtDate(t.at)}</span>
                  </span>
                  <Pill kind={st.kind} dot>{st.label}</Pill>
                </button>
              );
            })}
          </div>
        </Section>
      )}
      {bot.badges.length > 0 && (
        <Section title="Badges">
          <div style={S.row}>
            {bot.badges.map((b) => (
              <span key={b.id} class="chip" title={b.earned ? `Earned: ${b.label}` : `Not earned yet: ${b.label}`} style={{ display: "inline-flex", alignItems: "center", gap: 5, opacity: b.earned ? 1 : 0.45 }}>
                <Icon name={b.earned ? "star" : "lock"} size={12} />
                {b.label}
              </span>
            ))}
          </div>
        </Section>
      )}
      <Section title="Details">
        <Details rows={[
          ["agent", "Address", <code key="a" style={{ fontSize: "var(--pt-fs-sm)" }}>{bot.address}</code>],
          ["users", "Team", bot.workspaceName ?? "No team"],
          ["shield", "Accepts work from", ACCEPTS[bot.acceptsFrom] ?? bot.acceptsFrom],
          ["chart", "Done", `${bot.work.done7} this week · ${bot.work.done90} in 90 days${bot.work.failed90 ? ` · ${bot.work.failed90} failed` : ""}`],
          ["cal", "Created", fmtDate(bot.createdAt)],
        ]} />
      </Section>
    </>
  );
}

function PersonDetail({ data, person, onSelect, onChangeManager, onMessage, onAssign }: Props & { person: NetPerson }) {
  const manager = data.people.find((p) => p.userId === person.managerUserId);
  const reports = data.people.filter((p) => p.managerUserId === person.userId).sort((a, b) => a.name.localeCompare(b.name));
  const bots = data.bots.filter((b) => b.ownerUserId === person.userId).sort((a, b) => b.score.value - a.score.value);
  const self = person.userId === data.viewerUserId;
  return (
    <>
      <div style={S.hero}>
        <Orb id={person.userId} size={40} />
        <div style={S.name}>{person.name}{self && <span style={{ ...S.meta, fontWeight: "var(--fw-regular)" }}> (you)</span>}</div>
        <div style={S.meta}>{[person.title, person.teams[0]?.name].filter(Boolean).join(" · ") || person.email}</div>
        <div style={S.row}>
          <span class="chip">{ROLE_LABEL[person.role as keyof typeof ROLE_LABEL] ?? person.role}</span>
          {reports.length > 0 && <span class="chip">{plural(reports.length, "report")}</span>}
          {bots.length > 0 && <span class="chip">{plural(bots.length, "bot")}</span>}
        </div>
        {(onMessage && !self) || onAssign || data.canManage ? (
          <div style={{ ...S.row, marginTop: "var(--sp-1)" }}>
            {onMessage && !self && <Button size="sm" icon="mail" onClick={() => onMessage(person.userId)}>Message</Button>}
            {onAssign && <Button size="sm" icon="plus" onClick={() => onAssign({ userId: person.userId })}>Assign task</Button>}
            {data.canManage && <Button size="sm" icon="org" onClick={() => onChangeManager(person.userId)}>Change manager</Button>}
          </div>
        ) : null}
      </div>
      <Section title="Reports to">
        {manager ? <PersonRow p={manager} onSelect={onSelect} /> : <span style={S.meta}>Nobody. They are at the top.</span>}
      </Section>
      {reports.length > 0 && (
        <Section title="Direct reports">
          {reports.map((p) => <PersonRow key={p.userId} p={p} onSelect={onSelect} />)}
        </Section>
      )}
      {bots.length > 0 && (
        <Section title="Bots they own">
          {bots.map((b) => <BotRow key={b.address} b={b} onSelect={onSelect} meta={<TierPill tier={b.score.tier} />} />)}
        </Section>
      )}
      {person.teams.length > 0 && (
        <Section title="Teams">
          <div style={S.row}>{person.teams.map((t) => <span key={t.id} class="chip">{t.name}</span>)}</div>
        </Section>
      )}
      <Section title="Details">
        <Details rows={[
          ["mail", "Email", person.email],
          ["users", "Team", person.teams.map((t) => t.name).join(", ") || "No team"],
          ["key", "Role", ROLE_LABEL[person.role as keyof typeof ROLE_LABEL] ?? person.role],
          ["cal", "Joined", fmtDate(person.joinedAt)],
        ]} />
      </Section>
    </>
  );
}
