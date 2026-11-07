// Top-band island (S5): states by priority, click expands a card listing active runs and pending requests.
import { useRef } from "preact/hooks";
import { AppIcon, Breath, Button, Icon, IconButton, NeedsRing, ProgressLine, Shimmer } from "@mini/kit";
import { api } from "../api/client";
import { ISLAND_LABEL, type IslandEntry } from "../state/island";
import {
  appById, dismissedRequests, focusView, island, islandOpen, layout, livePending, navigate, openView, reviewRequestId, sortedIslandEntries, launchable,
} from "../state/store";
import { useFocusScope } from "@mini/kit";
import { getPages } from "../state/pages";
import { micActive, micBridge } from "./micRuntime";
import { startVoice, voiceAvailable } from "./voice/start";

const nameOf = (e: IslandEntry) => (e.appId.startsWith("core") ? "Mini" : appById.value.get(e.appId)?.manifest.name ?? e.appId);

function Progress({ e }: { e: IslandEntry }) {
  if (e.progress === undefined) return null;
  const total = 5;
  const done = Math.round(e.progress * total);
  return (
    <span role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(e.progress * 100)} aria-label="Progress" style={{ display: "inline-flex", gap: 2, flex: "none" }}>
      {Array.from({ length: total }, (_, i) => <span style={{ width: 11, height: 3, borderRadius: 2, background: i < done ? "var(--ink)" : i === done ? "var(--agent)" : "var(--hair2)", transition: "background-color var(--dur-layout) var(--ease)" }} />)}
    </span>
  );
}

function Face({ e }: { e: IslandEntry | null }) {
  if (!e) return <><Icon name="agent" size={13} /><span class="muted">Mini</span></>;
  switch (e.kind) {
    case "working":
      return <><Breath size={7} /><Shimmer style={{ fontWeight: 600, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{e.text || nameOf(e)}</Shimmer>{(e.label || e.progress !== undefined) && <span class="num" style={{ color: "var(--agent-ink)" }}>{e.label ?? `${Math.round((e.progress ?? 0) * 100)}%`}</span>}<span class="isl-line"><ProgressLine value={e.progress} label="Progress" /></span></>;
    case "needs":
      return <><NeedsRing><Breath still size={7} /></NeedsRing><span class="tx">{e.text}</span><span style={{ color: "var(--agent-ink)", fontWeight: 500 }}>Review</span></>;
    case "listening":
      return <><span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: "50%", background: "radial-gradient(circle at 35% 35%,#ffd2a8,var(--agent))", flex: "none" }} /><span class="tx">{e.text || "Listening…"}</span></>;
    case "done":
      return <><span style={{ color: "var(--ok-ink)", display: "flex" }}><Icon name="check" size={13} /></span><span class="tx">{e.text || "Done"}</span><span style={{ color: "var(--link)" }}>Open</span></>;
    case "admin":
      return <><Icon name="org" size={13} /><span class="tx">{e.text}</span><span class="muted">{nameOf(e)}</span></>;
    default:
      return <><Icon name="agent" size={13} /><span class="muted">Mini</span></>;
  }
}

function openEntry(e: IslandEntry) {
  islandOpen.value = false;
  if (e.requestId) { reviewRequestId.value = e.requestId; return; }
  if (e.appId.startsWith("core")) { openRequests(); return; }
  const it = layout.value.items.find((i) => i.appId === e.appId);
  if (it) focusView(it.id); else openView({ appId: e.appId });
}
function openRequests() {
  islandOpen.value = false;
  if (getPages().some((p) => p.id === "requests")) navigate("requests");
  else if (livePending.value[0]) reviewRequestId.value = livePending.value[0].id;
}

function Card() {
  const ref = useRef<HTMLDivElement>(null);
  useFocusScope(ref, { onEscape: () => { islandOpen.value = false; } });
  const top = island.value;
  const runs = sortedIslandEntries.value.filter((e) => !e.appId.startsWith("core"));
  const pending = livePending.value.filter((r) => !dismissedRequests.value.has(r.id)).slice(0, 4);
  const more = livePending.value.length - pending.length;
  return (
    <>
      <div class="isl-scrim" onClick={() => { islandOpen.value = false; }} />
      <div ref={ref} tabIndex={-1} class="island-card" role="dialog" aria-label="Activity">
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: top ? (top.kind === "needs" || top.kind === "working" || top.kind === "listening" ? "var(--agent-ink)" : "var(--muted)") : "var(--muted)" }}>{top ? ISLAND_LABEL[top.kind] : "All quiet"}</div>
            <div style={{ fontSize: 13.5, marginTop: 2, letterSpacing: "var(--track-title)" }}>{top ? top.text || nameOf(top) : "Nothing is running. Runs and requests will show up here."}</div>
          </div>
          <IconButton icon="x" label="Close" onClick={() => { islandOpen.value = false; }} />
        </div>
        {runs.map((e) => (
          <button type="button" class="isl-run" key={e.appId} onClick={() => openEntry(e)} style={{ border: 0, background: "transparent", padding: 0, textAlign: "left" }}>
            <span style={{ color: "var(--agent)", display: "flex" }}><AppIcon src={api.iconUrl(e.appId)} size={14} fallback="agent" /></span>
            <span style={{ fontWeight: 600 }}>{nameOf(e)}</span>
            <Progress e={e} />
            <span class="muted" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "right" }}>{e.text}</span>
            <span style={{ fontSize: 11.5, flex: "none", color: e.kind === "working" ? "var(--agent-ink)" : "var(--muted)" }}>{ISLAND_LABEL[e.kind]}</span>
          </button>
        ))}
        {pending.map((r) => (
          <div class="isl-need" key={r.id}>
            <NeedsRing><Breath still size={7} /></NeedsRing>
            <span class="s"><b>Needs you:</b> {r.summary}</span>
            <Button size="sm" onClick={() => { dismissedRequests.value = new Set([...dismissedRequests.value, r.id]); }}>Not now</Button>
            <Button size="sm" kind="primary" onClick={() => { islandOpen.value = false; reviewRequestId.value = r.id; }}>Review</Button>
          </div>
        ))}
        {more > 0 && <button type="button" class="btn ghost sm" onClick={openRequests} style={{ alignSelf: "flex-start", color: "var(--muted)" }}>{more} more waiting. Open requests</button>}
      </div>
    </>
  );
}

export function IslandView() {
  const e = island.value;
  // Voice Island when it is installed, the old Voice app otherwise (frame/voice/start.ts decides).
  const voice = voiceAvailable() || launchable.value.some((a) => a.id.split(".").pop() === "voice");
  const open = islandOpen.value;
  const mic = micActive.value;
  const micWho = mic ? appById.value.get(mic.appId)?.manifest.name ?? mic.appId : "";
  const label = e ? `${ISLAND_LABEL[e.kind]}: ${e.text}` : "Mini is idle";
  return (
    <>
      <div class="island-wrap" role="group" aria-label="Activity island">
        <button type="button" class="island" aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}. ${open ? "Close" : "Open"} activity`} onClick={() => { islandOpen.value = !open; }}>
          <Face e={e} />
        </button>
        {mic && (
          <button type="button" class="mic-live" data-testid="mic-live" aria-label={`Microphone in use by ${micWho}. Stop listening`} title={`${micWho} is using your microphone. Click to stop.`} onClick={() => micBridge.stopByUser()}>
            <span class="rec" aria-hidden="true" />Mic in use
          </button>
        )}
        {voice && <button type="button" class="voice" aria-label="Start voice" onClick={() => startVoice("button")}><Icon name="mic" size={13} />Voice</button>}
      </div>
      <div class="sr-only" role="status" aria-live="polite">{mic ? `Microphone in use by ${micWho}` : e && e.kind !== "rest" ? label : ""}</div>
    </>
  );
}

/** Rendered by the top band outside the centred wrapper so it can anchor to the band itself. */
export function IslandCard() { return islandOpen.value ? <Card /> : null; }
