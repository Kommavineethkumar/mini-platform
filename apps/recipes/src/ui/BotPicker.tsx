// A labelled control to pick the Bot a step or routine triggers. The Bots come from `agent.bots.list.v1` (or, for an older
// Agent, from the chats that are Bots). Same-titled Bots are told apart by role and mode; Bots that cannot run right now
// (disabled, paused, circuit open) are marked and cannot be newly chosen; a saved Bot that is no longer listed stays shown.
import { BotAvatar, LinkButton, Listbox, type ListboxOption } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { type BotInfo, botUnavailable } from "../core";
import { api } from "./api";

type State = { kind: "loading" } | { kind: "ready"; bots: BotInfo[] } | { kind: "unavailable" };

const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + "…" : t);

/** The quieter second line of an option, under the title: role and mode so two Bots with one title can be told apart, then why it is unavailable. */
export function botOptionSub(b: BotInfo): string {
  const why = botUnavailable(b);
  return [b.role ? clip(b.role, 40) : "no role", `${b.mode} mode`].join(" · ") + (why ? ` · Unavailable: ${why}` : "");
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
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    api.bots().then((bots) => {
      if (!live) return;
      setState({ kind: "ready", bots });
      // The list is up from its seeds; pictures arrive after and only redraw the faces.
      void api.botPictures(bots).then((p) => live && setPictures(p));
    }, () => live && setState({ kind: "unavailable" }));
    return () => { live = false; };
  }, [attempt]);

  const bots = state.kind === "ready" ? state.bots : [];
  const known = bots.some((b) => b.id === value);
  const missing = !!value && !known && state.kind !== "loading";
  const note = state.kind === "loading" ? "Loading bots…" : state.kind === "unavailable" ? "The Agent app isn't available, so bots can't be listed. A saved bot is kept." : bots.length === 0 ? "No bots yet. Create one in the Agent app." : null;
  const chosen = bots.find((b) => b.id === value);
  const choose = (id: string) => onChange(id, bots.find((b) => b.id === id)?.title ?? (id === value ? savedTitle ?? "" : ""));
  const face = (b: BotInfo) => <BotAvatar seed={b.look.seed} hue={b.look.hue} glyph={b.look.glyph} icon={b.look.icon} drawn={b.look.drawn} src={pictures[b.id]} size="sm" />;
  const options: ListboxOption[] = [
    ...((optional || !value) ? [{ value: "", label: optional ? "No Bot" : "Select a Bot" }] : []),
    ...bots.map((b) => ({ value: b.id, label: b.title, sub: botOptionSub(b), lead: face(b), disabled: !!botUnavailable(b) && b.id !== value })),
    ...(missing ? [{ value, label: `${savedTitle || value} · not in the list` }] : []),
    ...(state.kind === "loading" && value ? [{ value, label: savedTitle || value }] : []),
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
      <Listbox label={label} value={value} options={options} disabled={state.kind === "loading"} onChange={choose} />
      {chosen?.tagline && <div class="rc-sub">{chosen.tagline}</div>}
      {note && <div class="rc-sub" role="status">{note}</div>}
      {state.kind === "unavailable" && <LinkButton size="sm" tone="accent" onClick={() => {
        setState({ kind: "loading" });
        retry(n => n + 1);
      }}>Retry listing Bots</LinkButton>}
      {missing && state.kind === "ready" && <div class="rc-sub" role="status">This Bot is no longer in the Agent's list. It is kept as saved, and triggering it will be skipped or fail if it is gone.</div>}
    </div>
  );
}
