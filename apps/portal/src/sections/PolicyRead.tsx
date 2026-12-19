// Policy you can read (Labs, `labsPolicyRead`, off by default). Two views over one sentence table (../policyRead.ts):
//  - PolicyYouCanRead, on Home for every member: the published policy as plain sentences, each with what it changes for
//    you and where it comes from (which policy, which version, who published it, and who enforces it).
//  - PolicyReadsAs, beside the policy editor: the same sentences, rebuilt live from the form on screen, marked where the
//    draft is tighter or looser than what is in force.
// Both only read. Neither saves, publishes nor sends anything; the editor's own Save draft and Publish buttons are unchanged.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Pill, Section } from "@mini/kit";
import { mini } from "../host";
import { fmtTime, plural } from "../util";
import type { PolicyArea, Values } from "../policy";
import { CHANGE_LABEL, policyReadOn, readDraft, readPublished, sourceLine, tally, type Change, type PolicySentence, type PublishedArea } from "../policyRead";

interface MiniLike {
  settings?: Record<string, unknown>;
  on(event: "settings", fn: (s: Record<string, unknown>) => void): () => void;
}

/** The Portal app's Labs switch, as its settings say now and whenever they change. A host with no settings reads as off. */
export function usePolicyReadSwitch(m: MiniLike | undefined = mini as unknown as MiniLike): boolean {
  const read = () => { try { return policyReadOn(m?.settings); } catch { return false; } };
  const [on, setOn] = useState(read);
  useEffect(() => {
    if (!m) return;
    setOn(read());
    try { return m.on("settings", (s) => setOn(policyReadOn(s))); } catch { return; }
  }, [m]);
  return on;
}

const TEXT = { fontSize: "var(--fs-body)" } as const;
const META = { fontSize: "var(--fs-sm)", marginTop: "var(--sp-05)" } as const;

function Line({ s, source, change, was }: { s: PolicySentence; source?: string; change?: Change; was?: string }) {
  return (
    <li class="portal-row" data-sentence={s.id} data-change={change} style={{ alignItems: "flex-start", gap: "var(--sp-25)", padding: "var(--sp-2) 0" }}>
      <span aria-hidden="true" style={{ color: s.locks ? "var(--ink)" : "var(--muted)", paddingTop: "var(--sp-05)", flex: "none" }}><Icon name={s.locks ? "lock" : "info"} size={13} /></span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ ...TEXT, display: "block", color: s.isDefault && !change ? "var(--muted)" : undefined }}>{s.text}</span>
        {s.forYou && <span class="muted" style={{ ...META, display: "block" }}><b style={{ fontWeight: "var(--fw-medium)" }}>For you: </b>{s.forYou}</span>}
        {was && <span class="muted" style={{ ...META, display: "block" }}>Was: {was}</span>}
        <span class="muted" style={{ ...META, display: "block" }}>{source ? `${source} · ` : ""}{s.enforcement}</span>
      </span>
      {change && <Pill kind={change === "looser" ? "warn" : change === "tighter" ? "progress" : "neutral"}>{CHANGE_LABEL[change]}</Pill>}
      {!change && s.locks && <span class="sr-only" style={SR}>Set by your organisation</span>}
    </li>
  );
}
const SR = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" } as const;

const FIRST = 6;

/** Home, for every member: what the organisation's published policy sets, as sentences. */
export function PolicyYouCanRead({ policies, orgName, failure, loading = false, onRetry }: {
  policies: Record<string, PublishedArea | null | undefined> | undefined;
  orgName: string;
  /** Identity of the latest failed read, kept while a replacement read is pending. */
  failure?: object;
  loading?: boolean;
  onRetry?: () => Promise<void>;
}) {
  const [defaults, setDefaults] = useState(false);
  const [all, setAll] = useState(false);
  const [retrying, setRetrying] = useState<object | null>(null);
  const retryInFlight = useRef<object | null>(null);
  useEffect(() => () => { retryInFlight.current = null; }, []);

  const retry = async () => {
    if (!onRetry || !failure || loading || retryInFlight.current === failure) return;
    retryInFlight.current = failure;
    setRetrying(failure);
    try { await onRetry(); }
    finally {
      if (retryInFlight.current === failure) {
        retryInFlight.current = null;
        setRetrying(null);
      }
    }
  };
  const trying = loading && !!failure && retrying === failure;
  if (!policies) {
    if (!trying && (loading || !failure)) return null;
    return (
      <Section title="What your organisation sets">
        <div role={trying ? "status" : "alert"} style={TEXT}>
          {trying ? `Checking what ${orgName} sets. The rules still apply.` : `Portal could not load what ${orgName} sets, so it is not shown here. The rules still apply.`}
        </div>
        {onRetry && <div><Button size="sm" disabled={trying} onClick={() => void retry()}>{trying ? "Trying…" : "Try again"}</Button></div>}
      </Section>
    );
  }
  const readings = readPublished(policies, defaults);
  const count = readings.reduce((n, r) => n + r.sentences.length, 0);
  const rows = readings.flatMap((r) => r.sentences.map((s) => ({ r, s })));
  const shown = all ? rows : rows.slice(0, FIRST);
  return (
    <Section title="What your organisation sets" sub={defaults ? plural(count, "rule") : count ? `${plural(count, "thing")} set` : undefined}
      right={<Button size="sm" kind="ghost" pressed={defaults} onClick={() => setDefaults((x) => !x)}>{defaults ? "Hide Mini's defaults" : "Show Mini's defaults too"}</Button>}>
      {count === 0 ? <div class="muted" style={TEXT}>{orgName} has not set anything away from Mini's defaults. Your own settings decide.</div> : (
        <>
          <ul class="portal-list" aria-label={`${orgName} policy in plain sentences`}>
            {shown.map(({ r, s }) => {
              const by = r.publishedBy ? ` by ${r.publishedBy}` : "";
              const when = r.publishedAt ? `, published ${fmtTime(r.publishedAt)}${by}` : "";
              return <Line key={s.id} s={s} source={`${sourceLine(r, orgName)}${r.version ? when : ""}`} />;
            })}
          </ul>
          {rows.length > FIRST && <div><Button size="sm" kind="ghost" onClick={() => setAll((x) => !x)}>{all ? "Show fewer" : `Show all ${rows.length}`}</Button></div>}
        </>
      )}
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>A lock means {orgName} decided it for you. These are the rules in force now; drafts an admin is working on are not shown.</div>
    </Section>
  );
}

/** Beside the policy editor: the same sentences, rebuilt from the form as it is on screen, marked against what is in force. */
export function PolicyReadsAs({ area, publishedJson, published, values, orgName }: { area: PolicyArea; publishedJson: unknown; published: boolean; values: Values; orgName: string }) {
  const diff = readDraft(area, publishedJson, values);
  const t = tally(diff);
  const [onlyChanges, setOnlyChanges] = useState(false);
  const rows = onlyChanges ? diff.filter((d) => d.change) : diff;
  const summary = t.tighter + t.looser + t.changed === 0
    ? `Reads the same as ${published ? "the version in force" : "Mini's defaults"}.`
    : [t.tighter && `${plural(t.tighter, "line")} tighter`, t.looser && `${plural(t.looser, "line")} looser`, t.changed && `${plural(t.changed, "line")} changed`].filter(Boolean).join(", ") + ` than ${published ? "the version in force" : "Mini's defaults"}.`;
  return (
    <section aria-label="What members will read" class="card" style={{ padding: "var(--sp-3) var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        <b style={TEXT}>What members will read</b>
        <span class="muted" role="status" aria-live="polite" style={{ fontSize: "var(--fs-sm)", flex: "1 1 14em", minWidth: 0 }}>{summary}</span>
        <Button size="sm" kind="ghost" pressed={onlyChanges} onClick={() => setOnlyChanges((x) => !x)}>{onlyChanges ? "Show every line" : "Only what changed"}</Button>
      </div>
      {t.looser > 0 && <div role="note" style={{ fontSize: "var(--fs-sm)", color: "var(--warn-ink)" }}>Looser lines let members, or their agents, do more than they can now.</div>}
      {rows.length === 0 ? <div class="muted" style={TEXT}>Nothing changed yet.</div> : (
        <ul class="portal-list" aria-label="Policy in plain sentences">
          {rows.map((d) => <Line key={d.sentence.id + (d.change === "removed" || d.sentence.text.startsWith("Removed:") ? ":gone" : "")} s={d.sentence} change={d.change} was={d.change && d.change !== "added" && !d.sentence.text.startsWith("Removed:") ? d.was : undefined} />)}
        </ul>
      )}
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Written from the form on your screen, as {orgName} members would read it. This preview saves, publishes and sends nothing.</div>
    </section>
  );
}
