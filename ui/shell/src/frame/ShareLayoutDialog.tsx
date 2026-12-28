// Share… and Make this the team layout… (state/sharedLayouts.ts). Person: pick someone in the organisation and the parts, then
// send one direct message; too large for a message, it offers the layout as a file instead. Team: pick the workspace or project
// (only those the person manages), suggested or fixed, and the parts. The Portal enforces both again. Widgets the person built go with
// what they typed in them, so both name each one with that, and one with anything typed in it goes only when it is ticked.
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, useFocusScope, useOverlayHold, Checkbox, Radio, useLeaving } from "@mini/kit";
import "./shareLayout.css";
import { PART_LABEL, builtWidgets, fits, partsOf, pickParts, withoutBuilt, type PartName } from "@mini/types/layoutBundle";
import { findPeople, layoutFile, manageable, publishTeam, replacesWords, shareDialog, shareTo, sharingBusy, teamNow, type Mode, type Person, type TeamNow, type TeamTarget } from "../state/sharedLayouts";
import { toast } from "../state/store";

/** Give the person a file (the fallback when a layout is too large for a message). */
export function downloadText(name: string, text: string) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = name; a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch { toast("Mini could not save the file.", { icon: "warn" }); }
}

const targetKey = (t: TeamTarget) => JSON.stringify([t.account, t.org, t.level, t.id]);

export function ShareLayoutDialog() {
  const d = shareDialog.value;
  if (!d) return null;
  return <Dialog key={d.bundle.name + d.mode} />;
}

function Dialog() {
  const d = shareDialog.value!;
  const b = d.bundle;
  const has = partsOf(b);
  const [parts, setParts] = useState<PartName[]>(has);
  const built = builtWidgets(b);
  const [left, setLeft] = useState<ReadonlySet<string>>(() => new Set(built.filter((w) => w.typed).map((w) => w.id)));
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [who, setWho] = useState<Person | null>(null);
  const targets = manageable.value;
  const [target, setTarget] = useState(() => {
    const last = targets.at(-1);
    return last ? targetKey(last) : "";
  });
  const chosen = targets.find((t) => targetKey(t) === target), selectedTarget = !!chosen;
  /** The team layout there now, as shown to this person. Publishing replaces this one and no newer one. */
  const [shown, setShown] = useState<{ at: string; now: TeamNow } | null>(null);
  const [mode, setMode] = useState<Mode>("suggested");
  const [msg, setMsg] = useState<{ text: string; warn: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const close = () => { shareDialog.value = null; };
  // It covers the panes, so native pages (the Browser's webviews) are swapped for pictures while it is open.
  useOverlayHold("share-layout");

  useEffect(() => {
    if (d.mode !== "person") return;
    let live = true;
    const t = setTimeout(() => { findPeople(q).then((p) => { if (live) setPeople(p); }, () => { if (live) setPeople([]); }); }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [q, d.mode]);
  useEffect(() => {
    if (d.mode !== "team" || !chosen) return;
    let live = true;
    teamNow(chosen).then((now) => { if (live) setShown({ at: target, now }); }, () => { /* offline: publishing says so */ });
    return () => { live = false; };
  }, [target, selectedTarget, d.mode]);
  const going = withoutBuilt(b, left), picked = pickParts(going, parts), some = partsOf(picked).length > 0;
  const replaces = chosen && shown?.at === target ? replacesWords(shown.now, partsOf(picked), chosen.name) : null;
  // An aria-modal dialog keeps Tab and Shift+Tab inside it (its own Escape handler closes it, so the scope only traps).
  const modal = useLeaving<HTMLDivElement>();
  useFocusScope(box, { trap: true, autofocus: false });
  useEffect(() => { box.current?.querySelector<HTMLElement>("input")?.focus(); }, []);

  const fit = fits(picked, d.mode === "person" ? "message" : "setting");
  const toggle = (p: PartName) => setParts(parts.includes(p) ? parts.filter((x) => x !== p) : [...parts, p]);
  const toggleBuilt = (id: string) => { const next = new Set(left); if (!next.delete(id)) next.add(id); setLeft(next); };
  const busy = sharingBusy.value;

  const send = async () => {
    if (d.mode === "person") {
      if (!who) return;
      const r = await shareTo(who, going, parts);
      if (r.ok) { toast(r.message, { icon: "check" }); close(); } else setMsg({ text: r.message, warn: true });
    } else {
      const t = manageable.peek().find((x) => targetKey(x) === target);
      if (!t) return;
      const r = await publishTeam(t, going, mode, partsOf(picked), shown?.at === target ? shown.now : undefined);
      if (r.now) setShown({ at: target, now: r.now });
      if (r.ok) { toast(r.message, { icon: "check" }); close(); } else setMsg({ text: r.message, warn: true });
    }
  };
  const asFile = () => { const f = layoutFile(picked); downloadText(f.name, f.text); toast(`Saved ${f.name}. Send it any way you like; they open it from the layout picker.`, { icon: "check" }); close(); };

  return (
    <div ref={modal} class="sl-modal" data-mle-ui="" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={box} class="sl-dialog" role="dialog" onKeyDown={(e) => { if (e.key === "Escape") close(); }} aria-modal="true" aria-labelledby="sl-t">
        <h2 id="sl-t">{d.mode === "person" ? `Share “${b.name}”` : `Make “${b.name}” a team layout`}</h2>
        <div class="sl-sub">{d.mode === "person"
          ? "They get a copy in their layout picker under “Shared with me”. Nothing of theirs changes until they apply it. Files, tabs and conversations are never included."
          : "Members of that workspace or project see it in their layout picker. Suggested: anyone with no layout of their own follows it. Fixed: everyone sees it and cannot change what it sets."}</div>

        {d.mode === "person" ? (
          <>
            <div class="sl-h">Send to</div>
            <input class="lp-input" type="search" aria-label="Find a person" placeholder="Name or email" value={q} onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)} />
            <div class="sl-people" role="radiogroup" aria-label="People">
              {people.map((p) => (
                <Radio key={p.userId} name="sl-who" checked={who?.userId === p.userId} onChange={() => setWho(p)} label={p.name} />
              ))}
              {!people.length && <div class="lp-empty">No one found.</div>}
            </div>
          </>
        ) : (
          <>
            <div class="sl-h">Team layout of</div>
            <div class="sl-people" role="radiogroup" aria-label="Where">
              {targets.map((t) => (
                <Radio key={targetKey(t)} name="sl-where" checked={target === targetKey(t)} onChange={() => setTarget(targetKey(t))} label={t.name} sub={t.level === "project" ? "Project" : "Workspace"} />
              ))}
            </div>
            {!selectedTarget && <div class="sl-sub" role="status">{targets.length
              ? "The selected destination isn’t available here. Choose a workspace or project above."
              : "There’s no workspace or project available here to publish this layout to."}</div>}
            {replaces && <div class="sl-sub">{replaces}</div>}
            <div class="sl-h">Members</div>
            <div class="sl-people" role="radiogroup" aria-label="Mode">
              <Radio name="sl-mode" checked={mode === "suggested"} onChange={() => setMode("suggested")} label="Suggested" sub="members can keep their own" />
              <Radio name="sl-mode" checked={mode === "fixed"} onChange={() => setMode("fixed")} label="Fixed" sub="everyone sees it" />
            </div>
          </>
        )}

        <div class="sl-h">Include</div>
        <div class="sl-people" role="group" aria-label="Parts">
          {has.map((p) => (
            <Checkbox key={p} checked={parts.includes(p)} onChange={() => toggle(p)} label={PART_LABEL[p]} />
          ))}
        </div>

        {built.length > 0 && parts.includes("dashboard") && (
          <>
            <div class="sl-h" id="sl-built">Widgets you built</div>
            <div class="sl-sub">They go with their name and what you typed in them.</div>
            <fieldset class="sl-people" aria-labelledby="sl-built">
              {built.map((w) => <Checkbox key={w.id} checked={!left.has(w.id)} onChange={() => toggleBuilt(w.id)} label={w.title} sub={[w.about, w.typed].filter(Boolean).join(" · ") || undefined} />)}
            </fieldset>
          </>
        )}

        {!fit.ok && some && <Banner tone="danger">{fit.message}</Banner>}
        {msg && <Banner tone={msg.warn ? "danger" : "info"} role="status">{msg.text}</Banner>}
        <div class="sl-ft">
          {d.mode === "person" && !fit.ok && some && <button type="button" class="sl-btn" onClick={asFile}>Save as a file instead</button>}
          <span class="grow" />
          <button type="button" class="sl-btn" onClick={close}>Cancel</button>
          <button type="button" class="sl-btn primary" disabled={busy || !some || !fit.ok || (d.mode === "person" ? !who : !selectedTarget)} onClick={() => void send()}>
            {d.mode === "person" ? "Send" : "Publish"}
          </button>
        </div>
      </div>
    </div>
  );
}
