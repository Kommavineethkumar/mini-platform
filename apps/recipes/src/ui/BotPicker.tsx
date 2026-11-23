// A labelled control to pick the Bot a step or routine triggers. The Bots come from `agent.bots.list.v1` (or, for an older
// Agent, from the chats that are Bots). Same-titled Bots are told apart by role and mode; Bots that cannot run right now
// (disabled, paused, circuit open) are marked and cannot be newly chosen; a saved Bot that is no longer listed stays shown.
import { BotAvatar } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { type BotInfo, botUnavailable } from "../core";
import { api } from "./api";

type State = { kind: "loading" } | { kind: "ready"; bots: BotInfo[] } | { kind: "unavailable" };

const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + "…" : t);

/** What an option says: title, then role and mode so two Bots with one title can be told apart, then why it is unavailable. */
export function botOptionLabel(b: BotInfo): string {
  const why = botUnavailable(b);
  return [b.title, b.role ? clip(b.role, 40) : "no role", `${b.mode} mode`].join(" · ") + (why ? ` · Unavailable: ${why}` : "");
}

export function BotPicker({ label, value, savedTitle, optional, onChange }: {
  label: string;
  /** The chosen `botId` ("" for none). */
  value: string;
  /** The title saved with it, shown if the Bot is no longer in the list. */
  savedTitle?: string;
  /** Allow "No Bot". */
  optional?: boolean;
  onChange: (botId: string, botTitle: string) => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [pictures, setPictures] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    api.bots().then((bots) => {
      if (!live) return;
      setState({ kind: "ready", bots });
      // The list is up from its seeds; pictures arrive after and only redraw the faces.
      void api.botPictures(bots).then((p) => live && setPictures(p));
    }, () => live && setState({ kind: "unavailable" }));
    return () => { live = false; };
  }, []);

  const bots = state.kind === "ready" ? state.bots : [];
  const known = bots.some((b) => b.id === value);
  const missing = !!value && !known && state.kind !== "loading";
  const note = state.kind === "loading" ? "Loading Bots…" : state.kind === "unavailable" ? "Agent not available, so Bots cannot be listed. A saved Bot is kept." : bots.length === 0 ? "No Bots yet. Create one in the Agent." : null;
  const chosen = bots.find((b) => b.id === value);
  const choose = (id: string) => onChange(id, bots.find((b) => b.id === id)?.title ?? (id === value ? savedTitle ?? "" : ""));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <label>{label}
        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {chosen && <BotAvatar seed={chosen.look.seed} hue={chosen.look.hue} glyph={chosen.look.glyph} src={pictures[chosen.id]} size="md" />}
        <select aria-label={label} value={value} disabled={state.kind === "loading"} onChange={(e) => choose((e.target as HTMLSelectElement).value)}>
          {(optional || !value) && <option value="">{optional ? "No Bot" : "Select a Bot"}</option>}
          {bots.map((b) => <option key={b.id} value={b.id} disabled={!!botUnavailable(b) && b.id !== value}>{botOptionLabel(b)}</option>)}
          {missing && <option value={value}>{`${savedTitle || value} · not in the list`}</option>}
          {state.kind === "loading" && value && <option value={value}>{savedTitle || value}</option>}
        </select>
        </span>
      </label>
      {chosen?.tagline && <div class="rc-sub">{chosen.tagline}</div>}
      {note && <div class="rc-sub" role="status">{note}</div>}
      {missing && state.kind === "ready" && <div class="rc-sub" role="status">This Bot is no longer in the Agent's list. It is kept as saved, and triggering it will be skipped or fail if it is gone.</div>}
    </div>
  );
}
