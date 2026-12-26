// The motion lab: one host-free page that opens and closes the kit's moving parts on demand, so a transition can be
// looked at, stepped through frame by frame and captured (docs/design/design-system/motion.md says how). Not part of the
// shipped bundle (index.html is the only entry). Served by the dev server at /lab/motion/.
// URL: ?theme=light|dark &motion=full|reduced|off
import { render } from "preact";
import { useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, MenuItem, MenuSep, Popover, Segmented, Sheet, Tabs, ToastStack, Toggle, applyMotion, useBump, type MotionPref, type StackToast } from "@mini/kit";
import { crossfade } from "../../src/state/crossfade";
import "../../src/motion.css";

const q = new URLSearchParams(location.search);
const root = document.documentElement;
root.classList.toggle("dark", q.get("theme") === "dark");
const m = q.get("motion");
applyMotion(m === "reduced" || m === "off" || m === "full" ? m : "full");

/** A count as the sidebar draws one (sidebar.css, .sb-badge): it pops once when the number changes. */
function Count() {
  const [n, setN] = useState(3);
  const ref = useRef<HTMLSpanElement>(null);
  useBump(ref, n);
  return (
    <span class="lab-count">
      <Button onClick={() => setN(n + 1)}>Add one</Button>
      <span ref={ref} class="lab-badge">{n}</span>
    </span>
  );
}

function Lab() {
  const [dialog, setDialog] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; up?: boolean } | null>(null);
  const [checked, setChecked] = useState(false);
  const [on, setOn] = useState(false);
  const [seg, setSeg] = useState("a");
  const [tab, setTab] = useState("one");
  const [motion, setMotion] = useState<MotionPref>(m === "reduced" || m === "off" ? m : "full");
  const [toasts, setToasts] = useState<StackToast[]>([]);
  const [n, setN] = useState(1);
  const [steps, setSteps] = useState<"list" | "form" | null>(null);
  const [extra, setExtra] = useState(false);
  const openMenu = (e: MouseEvent, up?: boolean) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: up ? r.top - 4 : r.bottom + 4, up }); };
  return (
    <div class="lab">
      <h1>Motion lab</h1>
      <div class="lab-row">
        <Segmented<MotionPref> label="Motion" value={motion} onChange={(v) => { setMotion(v); applyMotion(v); }} items={[{ value: "full", label: "Full" }, { value: "reduced", label: "Reduced" }, { value: "off", label: "Off" }]} />
        <Button onClick={() => crossfade(() => { root.classList.toggle("dark"); })}>Light / dark</Button>
      </div>
      <div class="lab-row">
        <Button kind="primary" onClick={() => setDialog(true)}>Open dialog</Button>
        <Button onClick={() => { setSteps("list"); setExtra(false); }}>Open a dialog with steps</Button>
        <Button onClick={() => setSheet(true)}>Open sheet</Button>
        <Button onClick={(e) => openMenu(e)}>Open menu</Button>
        <Button onClick={() => { setToasts((t) => [...t, { id: n, text: `Saved note ${n}`, kind: "ok" }]); setN(n + 1); }}>Add toast</Button>
      </div>
      <div class="lab-row">
        <Checkbox checked={checked} onChange={setChecked} label="Remember this" />
        <Toggle on={on} onChange={setOn} label="Switch" />
        <Count />
        <Segmented value={seg} onChange={setSeg} label="Range" items={[{ value: "a", label: "Day" }, { value: "b", label: "Week" }, { value: "c", label: "Month" }]} />
        <Tabs value={tab} onChange={setTab} label="Sections" items={[{ value: "one", label: "Overview" }, { value: "two", label: "Activity" }, { value: "three", label: "Settings" }]} />
      </div>
      <div class="lab-stage">
        {sheet && <Sheet title="Details" sub="Item 42" width={320} scrim onClose={() => setSheet(false)} footer={<Button kind="primary" onClick={() => setSheet(false)}>Done</Button>}><div>A side sheet. It leaves by the edge it came from.</div></Sheet>}
      </div>
      <div class="lab-row lab-bottom"><Button onClick={(e) => openMenu(e, true)}>Open menu upwards</Button></div>
      {dialog && (
        <Dialog title="Delete this note?" sub="This cannot be undone." width={400} onClose={() => setDialog(false)}
          footer={<><Button kind="ghost" onClick={() => setDialog(false)}>Cancel</Button><Button kind="danger" onClick={() => setDialog(false)}>Delete</Button></>}>
          <div>The note and its history will be removed from this workspace.</div>
        </Dialog>
      )}
      {steps && (
        <Dialog title={steps === "list" ? "Goals" : "A new goal"} sub="It changes size as you go on." width={420} onClose={() => setSteps(null)}
          footer={steps === "list" ? <Button kind="primary" onClick={() => setSteps("form")}>Add a goal</Button> : <Button onClick={() => setSteps("list")}>Back</Button>}>
          {steps === "list" ? ["Open the beta", "Move the office", "Hire a designer", "Write the guide", "Plan the summer"].map((g) => <div key={g} class="lab-goal">{g}</div>) : <div>What do you want to get done?</div>}
          {steps === "form" && <Button class="flush" kind="ghost" onClick={() => setExtra(!extra)}>{extra ? "Less" : "More"}</Button>}
          {steps === "form" && extra && <div class="lab-goal">By when, who with, and what it needs before it can start.</div>}
        </Dialog>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} up={menu.up} width={220} label="Lab menu" onClose={() => setMenu(null)}>
          <MenuItem icon="edit" onClick={() => setMenu(null)}>Rename</MenuItem>
          <MenuItem icon="copy" shortcut="⌘D" onClick={() => setMenu(null)}>Duplicate</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" danger onClick={() => setMenu(null)}>Delete</MenuItem>
        </Popover>
      )}
      <ToastStack items={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  );
}

const style = document.createElement("style");
style.textContent = `
html, body { margin: 0; height: 100%; background: var(--ground); color: var(--ink); }
.lab { padding: 24px; display: flex; flex-direction: column; gap: 16px; min-height: 100%; box-sizing: border-box; }
.lab h1 { margin: 0; font-size: 15px; font-weight: 650; }
.lab-row { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.lab-goal { padding: 14px 0; }
.lab-stage { position: relative; flex: 1; min-height: 260px; border: 1px solid var(--hair); border-radius: 12px; background: var(--raised); overflow: hidden; }
.lab-bottom { margin-top: auto; }
.lab-count { position: relative; display: inline-flex; align-items: center; gap: 8px; }
.lab-badge { min-width: 16px; height: 16px; padding: 0 4.5px; box-sizing: border-box; border-radius: var(--r-md); background: var(--danger); color: var(--on-badge, #fff); font-size: 10px; font-weight: 600; line-height: 16px; text-align: center; font-variant-numeric: tabular-nums; }
`;
document.head.appendChild(style);
const mount = document.getElementById("root");
if (!mount) throw new Error("#root missing");
render(<Lab />, mount);
(window as unknown as { __ready: boolean }).__ready = true;
