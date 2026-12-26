// The board kit of a task's canvas, among its controls: the one the Agent made for this work, the setup's, one of the person's own or
// Mini's. A kit is only a look (colours, words, small objects), so changing it changes nothing of the work.
import { Button, LinkButton, Select } from "@mini/kit";
import { type BoardKit, checkKit, FACES, type Face } from "@mini/boardkit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { OWN_KIT, TASK_KIT } from "../../../core/harness/picture";
import type { WorkState } from "../../../core/harness/types";
import type { Controller, UiState } from "../../controller";
import { artOf } from "./kitArt";

/** The colours a person meets most, by what they stand behind. */
const SWATCHES: readonly { face: Face; label: string }[] = [{ face: "blue", label: "Where things are kept" }, { face: "sun", label: "Limits and goals" }, { face: "leaf", label: "What changes" }, { face: "rose", label: "Working parts" }, { face: "sky", label: "What stays outside" }, { face: "tom", label: "Problems" }];
const FROM: Readonly<Record<NonNullable<WorkState["kitFrom"]>, string>> = { task: "Made for this task by the Agent", setup: "Kept for this setup", you: "Your choice for this task", mini: "Mini's own look" };

export function Look({ c, s, w, setup, setupKit }: { c: Controller; s: UiState; w: WorkState; setup: string; setupKit?: BoardKit }) {
  const [mine, setMine] = useState<BoardKit[]>(), [no, setNo] = useState(""), [saved, setSaved] = useState<{ id: string; where: "Canvas" | "Builder" } | null>(null);
  useEffect(() => {
    let here = true;
    const valid = (raw: unknown): BoardKit[] =>
      (Array.isArray(raw) ? raw : []).flatMap((k) => { const got = checkKit(k, { kept: true }); return "kit" in got ? [got.kit] : []; });
    // Discover kits from Canvas and Builder independently so Agent works with either, both, or neither installed.
    void Promise.all([
      c.mini.call<{ kits?: unknown[] }>("canvas.kit.list.v1", {}).catch(() => null),
      c.mini.call<{ kits?: unknown[] }>("builder.kit.list.v1", {}).catch(() => null),
    ]).then(([fromCanvas, fromBuilder]) => {
      if (!here) return;
      if (!fromCanvas && !fromBuilder) return;
      const byId = new Map<string, BoardKit>();
      for (const k of valid(fromBuilder?.kits)) byId.set(k.id, k);
      for (const k of valid(fromCanvas?.kits)) byId.set(k.id, k);
      setMine([...byId.values()].sort((a, b) => a.name.localeCompare(b.name)));
    });
    return () => { here = false; };
  }, []);
  const kept = s.workPanel?.kept.kit, kit = w.kit, own = kept ?? setupKit;
  const forAll = !!kit && !!kept && JSON.stringify(kit) === JSON.stringify(kept);
  const isBuiltIn = !!kit && !kept && !!setupKit && JSON.stringify(kit) === JSON.stringify(setupKit);
  const all = useMemo(() => {
    const out = new Map<string, { label: string; kit?: BoardKit; from: NonNullable<WorkState["kitFrom"]> }>([[OWN_KIT, { label: "Mini's own", from: "mini" }]]);
    if (w.taskKit) out.set(TASK_KIT, { label: `${w.taskKit.name}, made for this`, kit: w.taskKit, from: "task" });
    if (kept) out.set("setup", { label: `${kept.name}, kept for ${setup}`, kit: kept, from: "setup" });
    if (setupKit && (!kept || JSON.stringify(setupKit) !== JSON.stringify(kept))) out.set(kept ? "setup-own" : "setup", { label: `${setupKit.name}, from ${setup}`, kit: setupKit, from: "setup" });
    for (const k of mine ?? []) out.set(`my:${k.id}`, { label: k.name, kit: k, from: "you" });
    return out;
  }, [w.taskKit, kept, setupKit, mine, setup]);
  const at = !kit ? OWN_KIT : w.kitFrom === "task" ? TASK_KIT : [...all].find(([, x]) => x.kit && JSON.stringify(x.kit) === JSON.stringify(kit))?.[0] ?? (w.kitFrom === "setup" && own ? "setup" : "here");
  const objects = (kit?.objects ?? []).slice(0, 6);
  // The color field speaks at every move of the hand: the place it rests at is what counts.
  const later = useRef<ReturnType<typeof setTimeout>>();
  const color = (face: Face, hex: string) => { clearTimeout(later.current); later.current = setTimeout(() => void c.workPanel.kitColor(face, hex).then((x) => setNo(x ?? "")), 250); };
  const save = async () => {
    if (!kit) return;
    const fromCanvas = await c.mini.call<{ saved?: boolean; problems?: string[] }>("canvas.kit.save.v1", { kit }).catch(() => null);
    if (fromCanvas?.saved) {
      setSaved({ id: kit.id, where: "Canvas" });
      setMine([...(mine ?? []).filter((k) => k.id !== kit.id), kit]);
      setNo("");
      return;
    }
    if (fromCanvas && !fromCanvas.saved) {
      setNo(fromCanvas.problems?.[0] ?? "Canvas did not keep this kit.");
      return;
    }
    // Canvas is not installed or unavailable: fall back to Builder's local kit shelf.
    const fromBuilder = await c.mini.call<{ saved?: boolean }>("builder.kit.create.v1", { kit }).catch(() => null);
    if (fromBuilder?.saved) {
      setSaved({ id: kit.id, where: "Builder" });
      setMine([...(mine ?? []).filter((k) => k.id !== kit.id), kit]);
      setNo("");
    } else {
      setNo("Install Canvas or Builder to save board kits on this device.");
    }
  };
  return (
    <section class="dk-part dk-look" aria-label="Board kit">
      <Select label="Board kit" value={at} onChange={(v) => { const x = all.get(v); if (x) void c.workPanel.useKit(x.kit, x.from); }} options={[...[...all].map(([value, x]) => ({ value, label: x.label })), ...(at === "here" ? [{ value: "here", label: kit!.name }] : [])]} />
      <span class="muted dk-small">{w.kitFrom ? FROM[w.kitFrom] : "The Agent makes one when it draws the work."}</span>
      {objects.length > 0 && <div class="dk-objects">{objects.map((o) => <img key={o.name} src={artOf(o.name, kit)} width={40} height={42} alt={o.for} title={o.for} />)}</div>}
      {w.picture && <div class="dk-swatches" role="group" aria-label="Colors">{SWATCHES.map(({ face, label }) => { const now = kit?.colors?.[face] ?? FACES[face]; return <label key={face} class="dk-swatch" title={label} style={{ background: now }}><input type="color" aria-label={`Color: ${label}`} value={now} onInput={(e) => color(face, (e.target as HTMLInputElement).value)} /></label>; })}</div>}
      {no && <p class="tg-no" role="alert">{no}</p>}
      {kit && !w.closed && (forAll ? <p class="dk-small">Used for every {setup} task. <LinkButton onClick={() => void c.workPanel.keepKit(undefined)}>Stop</LinkButton></p> : isBuiltIn ? <p class="dk-small">Comes with {setup}.</p> : <div><Button size="sm" onClick={() => void c.workPanel.keepKit(kit).then((x) => setNo(x ?? ""))}>Use for every {setup} task</Button></div>)}
      {kit && mine && !mine.some((k) => k.id === kit.id) && <div><Button size="sm" kind="ghost" onClick={() => void save()}>Save to my kits</Button></div>}
      {kit && saved?.id === kit.id && <p class="muted dk-small" role="status">Saved with your board kits in {saved.where}.</p>}
    </section>
  );
}
