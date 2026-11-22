// The live sections of the menu bar popover, drawn from the glance model (state/glanceModel.ts). Each section draws
// nothing when it has nothing. A press is sent to the main shell and the row waits for its answer.
import { useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { GlanceAct, GlanceModel } from "../../state/glanceModel";
import { sendGlanceAct } from "../../state/glancePresenter";

const FAILED = "That did not work";

/** Presses in flight and the last failure, per row key. A row ignores a second press while its first is unanswered. */
function useActs() {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<Readonly<Record<string, string>>>({});
  const run = async (key: string, act: GlanceAct) => {
    if (busy.has(key)) return;
    setBusy((b) => new Set(b).add(key));
    setFailed((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== key)));
    const r = await sendGlanceAct(act);
    setBusy((b) => new Set([...b].filter((k) => k !== key)));
    if (!r.ok) setFailed((f) => ({ ...f, [key]: r.message || FAILED }));
  };
  return { busy, failed, run };
}

const open = (target: Extract<GlanceAct, { kind: "open" }>["target"]) => { void sendGlanceAct({ kind: "open", target }); };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function Progress({ value }: { value: number | null | undefined }) {
  if (value === undefined) return null;
  const known = typeof value === "number";
  return (
    <div class={`mb-bar${known ? "" : " busy"}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? Math.round(value * 100) : undefined}>
      <span style={known ? { width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` } : undefined} />
    </div>
  );
}

export function NeedsYou({ model }: { model: GlanceModel }) {
  const { busy, failed, run } = useActs();
  const total = model.counts.requests;
  if (!total) return null;
  return (
    <section class="mb-sec" aria-label="Needs you">
      <h2 class="mb-h">Needs you</h2>
      {model.requests.length === 0 && <div class="mb-note">{plural(total, "request")} waiting. Open Mini to review.</div>}
      {model.requests.map((r) => (
        <div class="mb-req" key={r.id} data-risk={r.risk}>
          <div class="mb-req-text">
            <span class="app">{r.appName}</span>
            <span class="sum">{r.summary}</span>
          </div>
          <div class="mb-req-acts">
            <button type="button" class="btn sm" data-needs disabled={busy.has(r.id)} aria-label={`Deny: ${r.appName}, ${r.summary}`} onClick={() => run(r.id, { kind: "decide", id: r.id, decision: "deny" })}>Deny</button>
            {r.inPlace
              ? <button type="button" class="btn primary sm" disabled={busy.has(r.id)} aria-label={`Allow: ${r.appName}, ${r.summary}`} onClick={() => run(r.id, { kind: "decide", id: r.id, decision: "allow" })}>Allow</button>
              : <button type="button" class="btn sm" onClick={() => open("requests")}>Review in Mini</button>}
          </div>
          {failed[r.id] && <div class="mb-err" role="alert">{failed[r.id]}</div>}
        </div>
      ))}
      {model.requestsMore > 0 && model.requests.length > 0 && (
        <button type="button" class="mb-row" onClick={() => open("requests")}>
          <span class="lbl">{model.requestsMore} more…</span>
        </button>
      )}
    </section>
  );
}

export function NowList({ model }: { model: GlanceModel }) {
  const { busy, failed, run } = useActs();
  if (!model.activities.length) return null;
  return (
    <section class="mb-sec" aria-label="Now">
      <h2 class="mb-h">Now</h2>
      {model.activities.map((a) => (
        <div class={`mb-act${a.ended ? " ended" : ""}`} key={a.key}>
          <button type="button" class="mb-act-main" aria-label={`${a.appName}: ${a.title}`} onClick={() => open({ appId: a.appId })}>
            <Icon name={a.icon ?? "zap"} size={15} color={a.tint ? `var(--${a.tint})` : "var(--muted)"} />
            <span class="mb-act-text">
              <span class="ttl">{a.title}</span>
              <span class="sub">{a.subtitle ?? a.appName}</span>
            </span>
          </button>
          {a.actions.length > 0 && (
            <div class="mb-req-acts">
              {a.actions.map((x) => {
                const key = `${a.key}/${x.id}`;
                return <button type="button" class="btn sm" key={x.id} disabled={busy.has(key)} onClick={() => run(key, { kind: "activity", key: a.key, action: x.id })}>{x.label}</button>;
              })}
            </div>
          )}
          <Progress value={a.progress} />
          {a.actions.map((x) => failed[`${a.key}/${x.id}`]).filter(Boolean).slice(0, 1).map((m) => <div class="mb-err" role="alert">{m}</div>)}
        </div>
      ))}
    </section>
  );
}

export function StatusRow({ model }: { model: GlanceModel }) {
  if (!model.status.length && !model.widgets.length) return null;
  return (
    <section class="mb-sec" aria-label="Status">
      {model.status.length > 0 && (
        <div class="mb-chips">
          {model.status.map((s) => (
            <button type="button" class="mb-chip" key={s.appId} onClick={() => open({ appId: s.appId })}>
              <Icon name={s.icon} size={13} color={s.tint ? `var(--${s.tint})` : "var(--muted)"} />
              {s.text && <span>{s.text}</span>}
            </button>
          ))}
        </div>
      )}
      {model.widgets.map((w) => (
        <button type="button" class="mb-row" key={`${w.appId}/${w.widget}`} onClick={() => open({ appId: w.appId })}>
          <span class="lbl">{w.title}</span>
          <span class="mb-val">{w.text}</span>
        </button>
      ))}
    </section>
  );
}

export function QuickActions({ model }: { model: GlanceModel }) {
  const { busy, failed, run } = useActs();
  if (!model.actions.length) return null;
  const error = model.actions.map((a) => failed[`${a.appId}/${a.id}`]).find(Boolean);
  return (
    <section class="mb-sec" aria-label="Quick actions">
      <div class="mb-quick">
        {model.actions.map((a) => {
          const key = `${a.appId}/${a.id}`;
          return (
            <button type="button" class="mb-chip" key={key} disabled={busy.has(key)} onClick={() => run(key, { kind: "action", appId: a.appId, id: a.id })}>
              <Icon name={a.icon ?? "zap"} size={13} color="var(--muted)" />
              <span>{a.label}</span>
            </button>
          );
        })}
      </div>
      {error && <div class="mb-err" role="alert">{error}</div>}
    </section>
  );
}

/** Whether any live section would draw. */
export const glanceIsQuiet = (m: GlanceModel): boolean =>
  !m.counts.requests && !m.activities.length && !m.status.length && !m.widgets.length && !m.actions.length;
