// The kit gallery: one host-free page that renders every exported component of @mini/kit in its main variants and
// states, from fixed data, for the screenshot harness (tools/shots). Not part of the shipped bundle (index.html is the
// only entry). Read ../../../../tools/shots/README.md for how it is captured.
//
// Conventions the capture script relies on:
//   [data-shot]    one section per component group; the script takes one PNG of each (id is the file name)
//   [data-cell]    one variant inside a section; a stable id, `<group>--<variant>`
//   [data-force]   "hover" | "active" | "focus" | "focus-visible": the script forces that pseudo-state on the first
//                  interactive element inside (Chrome DevTools CSS.forcePseudoState), so no state is faked with CSS
//   window.__ready true once the page has rendered and its fonts and images have settled
//
// Nothing here may read the clock, a random number or the network. Every "now" is passed in as FIXED_NOW.
// URL: ?pack=<theme pack id> ?theme=light|dark &density=compact &look=liquid &contrast=more &transparency=reduced &accent=<name>
import { render, type ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import {
  AgentStatus, AppIcon, Avatar, Badge, Bars, Breath, BotAvatar, BOT_AVATAR_STATES, BOT_AVATAR_SIZES, Button, Card, Checkbox,
  CodeInput, CollabFieldLock, CollabStatusPill, ConnectionPill, Dialog, Dot, Empty, ErrorNote, Field, GlanceBody, HeatGrid,
  HiddenBody, Icon, IconButton, IconSwapButton, KV, Kbd, Listbox, Locked, LiveBar, LivePeople, MenuItem, MenuSep,
  MetricExplainer, ModelEffortSelector, NeedsRing, PageHead, PeerCursor, PeerSelection, Pill, Popover, PresenceStack,
  ProgressLine, ProgressRing, Radio, RedactedBody, RewindScrubber, Ring, Scrim, SegBar, Section, Segmented, Select,
  SetupChecklistCard, SettingRow, Sheet, Shimmer, Skeleton, Spinner, Stat, StatePanel, StepsBar, Stepper, SubNav, SvgIcon,
  ColorField, DateField, FilePicker, NumberField, Range, TimeField,
  Table, Tabs, TextArea, Thinking, Ticks, Tile, Toast, ToastStack, Toggle, WidgetBody, WidgetCard, WidgetDetail,
  WidgetSkeleton, WidgetStateLine, WidgetSummary, Who,
  ApprovalCard, Banner, BecauseLine, ButtonLink, Chip, ChipGroup, EmptyPanel, FailureCard, LinkButton, ListRow, PaneMark,
  PermissionMark, SideHead, Toolbar, ToolbarButton, ToolbarGroup, ToolbarSeparator,
  formatShortcut, setTooltipMode,
  type CollabPeerLike, type CollabScopeLike, type LiveSessionLike, type WgData,
} from "@mini/kit";
import { applyThemePack, parseThemePack } from "../../src/state/themePack";
import "./gallery.css";

// The gallery shows the kit's own tooltip (the kit's default is the OS title); the shell does the same at start-up.
setTooltipMode("kit");

const FIXED_NOW = Date.UTC(2026, 0, 15, 9, 30, 0);
const MIN = 60_000;

// ------------------------------------------------------------------ appearance from the URL
const q = new URLSearchParams(location.search);
const root = document.documentElement;
root.classList.toggle("dark", q.get("theme") === "dark");
const set = (key: string, attr: string, off?: string) => { const v = q.get(key); if (v && v !== off) root.setAttribute(attr, v); };
set("density", "data-density", "comfortable");
set("contrast", "data-contrast", "system");
set("transparency", "data-transparency", "system");
set("accent", "data-accent", "system");
if (q.get("look") === "liquid") root.setAttribute("data-material", "liquid");
root.setAttribute("data-motion", "reduced");
// ?pack=<id> paints one of the ten bundled theme packs' palette, so the form controls can be looked at in every theme.
const bundledPacks = import.meta.glob("../../src/themes/*/theme.json", { eager: true, import: "default" });
const packId = q.get("pack");
if (packId) {
  const raw = Object.entries(bundledPacks).find(([path]) => path.includes(`/themes/${packId}/`))?.[1];
  const parsed = raw ? parseThemePack(raw) : null;
  if (parsed?.ok) applyThemePack(parsed.pack);
}

// ------------------------------------------------------------------ layout helpers
const Sec = ({ id, title, children }: { id: string; title: string; children: ComponentChildren }) => (
  <section class="gal-sec" data-shot={`kit-${id}`}>
    <h2>{title}</h2>
    <div class="gal-grid">{children}</div>
  </section>
);
type CellProps = { id: string; cap?: string; wide?: boolean; half?: boolean; col?: boolean; children: ComponentChildren };
const Cell = ({ id, cap, wide, half, col, children }: CellProps) => (
  <div class={`gal-cell${wide ? " wide" : ""}${half ? " half" : ""}`} data-cell={id}>
    <div class={`gal-stage${col ? " col" : ""}`}>{children}</div>
    <div class="gal-cap">{cap ?? id.split("--")[1]}</div>
  </div>
);
/** Marks the first interactive element inside for a forced pseudo-state (see the header). `display: contents` keeps layout. */
const Force = ({ state, children }: { state: "hover" | "active" | "focus" | "focus-visible"; children: ComponentChildren }) => (
  <span data-force={state} style={{ display: "contents" }}>{children}</span>
);
const noop = () => {};
const Frame = ({ tall, short, children }: { tall?: boolean; short?: boolean; children: ComponentChildren }) => (
  <div class={`gal-frame${tall ? " tall" : ""}${short ? " short" : ""}`}>{children}</div>
);

// ------------------------------------------------------------------ fixed data
const OPTIONS = [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }, { value: "c", label: "Gamma" }];
const LB_OPTIONS = [
  { value: "a", label: "Alpha", sub: "First of three" },
  { value: "b", label: "Beta", sub: "Second of three" },
  { value: "c", label: "Gamma", disabled: true },
];
const PEERS: CollabPeerLike[] = [
  { id: "p1", name: "Ada Lovelace", role: "owner", hue: 0, selection: ["row-1"], editing: "title", at: FIXED_NOW },
  { id: "p2", name: "Grace Hopper", role: "developer", hue: 1, selection: ["row-2"], cursor: { x: 120, y: 24 }, at: FIXED_NOW },
  { id: "p3", name: "Alan Turing", role: "viewer", hue: 2, at: FIXED_NOW },
  { id: "p4", name: "Edsger Dijkstra", role: "member", hue: 3, at: FIXED_NOW },
  { id: "p5", name: "Barbara Liskov", role: "manager", hue: 4, at: FIXED_NOW },
  { id: "p6", name: "Donald Knuth", role: "guest", hue: 5, at: FIXED_NOW },
];
const scope = (kind: CollabScopeLike["kind"], role: string, canWrite: boolean): CollabScopeLike => ({
  kind, role, label: { workspace: "Studio", project: kind === "project" ? "Launch" : undefined },
  capabilities: { canRead: true, canWrite, canArrange: canWrite, isPersonal: kind === "personal" }, self: { id: "me", name: "Me" },
});
const person = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, name, hue: null, me: false, host: false, hand: null, reaction: null, focus: null, ...extra });
const LIVE_PEOPLE = [
  person("h", "Hana Host", { host: true, hue: 1 }),
  person("m", "Me", { me: true, hue: 3 }),
  person("r", "Raised Hand", { hand: 1, hue: 5 }),
  person("x", "Reacting", { reaction: "applause", hue: 2 }),
  person("f", "Focused", { focus: "notes", hue: 4 }),
];
const liveSession = (phase: "idle" | "live" | "ended", host: boolean, timer = true): LiveSessionLike => {
  const snapshot = {
    state: phase === "idle" ? null : {
      title: "Weekly review", kind: "review", host: { id: "h", name: "Hana Host" }, startedAt: FIXED_NOW - 12 * MIN,
      endedAt: phase === "ended" ? FIXED_NOW - MIN : null,
      timer: timer ? { label: "Discussion", startedAt: FIXED_NOW - 2 * MIN, endsAt: FIXED_NOW + 8 * MIN } : null, spotlight: null,
    },
    phase, people: LIVE_PEOPLE, hands: LIVE_PEOPLE.filter((p) => p.hand), bursts: [],
    me: { id: "m", name: "Me", hand: false, host },
    hostHere: host, canStart: phase === "idle", canControl: host, canTakeOver: !host,
  };
  const ok = async () => ({ ok: true }) as never;
  return { snapshot: () => snapshot as never, subscribe: () => noop, end: ok, takeOver: ok, passHost: ok, setTimer: ok, clearTimer: ok, raiseHand: () => true, react: () => true };
};
const WG_LIST: WgData = {
  kind: "list", title: "Today", subtitle: "3 items", updatedAt: FIXED_NOW - 5 * MIN,
  items: [
    { id: "1", title: "Review the launch plan", subtitle: "Due today", icon: "check", badge: "New", time: FIXED_NOW - 30 * MIN },
    { id: "2", title: "Reply to Ada", subtitle: "Mail", avatar: { seed: "ada", hue: 210 }, time: FIXED_NOW - 90 * MIN },
    { id: "3", title: "Standup notes", icon: "doc", tint: "agent", time: FIXED_NOW - 200 * MIN },
  ],
  footer: { text: "Open all" },
};
const WG_METRIC: WgData = { kind: "metric", title: "Revenue", value: "12.4", unit: "k", delta: { value: 3.2, good: true }, caption: "this week", updatedAt: FIXED_NOW - MIN };
const WG_CHART: WgData = {
  kind: "chart", title: "Visits", chart: "bar", updatedAt: FIXED_NOW - MIN,
  series: [{ name: "Visits", points: [["Mon", 4], ["Tue", 7], ["Wed", 5], ["Thu", 9], ["Fri", 6]] }],
};
const WG_PROGRESS: WgData = { kind: "progress", title: "Quota", progress: { value: 7, max: 10, label: "7 of 10" }, updatedAt: FIXED_NOW - MIN };
const WG_TABLE: WgData = { kind: "table", title: "Orders", columns: ["Name", "Qty"], rows: [["Pens", 12], ["Ink", 3], ["Paper", 40]], updatedAt: FIXED_NOW - MIN };
const WG_EMPTY: WgData = { kind: "list", title: "Inbox", items: [], empty: { text: "Nothing waiting for you" } };
const WG_MD: WgData = { kind: "markdown", title: "Note", markdown: "A short note.", updatedAt: FIXED_NOW - MIN };

// ------------------------------------------------------------------ sections that need state
function Interactive() {
  const [on, setOn] = useState(true);
  const [seg, setSeg] = useState("b");
  const [tab, setTab] = useState("two");
  const [sel, setSel] = useState("a");
  return (
    <Sec id="controls-interactive" title="Controls (stateful, fixed start)">
      <Cell id="kit-controls-interactive--toggle-on"><Toggle on={on} onChange={setOn} label="Notifications" /></Cell>
      <Cell id="kit-controls-interactive--segmented"><Segmented items={[{ value: "a", label: "One" }, { value: "b", label: "Two" }, { value: "c", label: "Three" }]} value={seg} onChange={setSeg} label="Pick" /></Cell>
      <Cell id="kit-controls-interactive--tabs"><Tabs items={[{ value: "one", label: "Overview" }, { value: "two", label: "Activity" }, { value: "three", label: "Settings" }]} value={tab} onChange={setTab} label="Sections" /></Cell>
      <Cell id="kit-controls-interactive--select"><Select label="Letter" value={sel} options={OPTIONS} onChange={setSel} width={160} /></Cell>
    </Sec>
  );
}

function App() {
  return (
    <div class="gal">
      {/* Overlays that float are first so their page coordinates stay inside the first screen (the popover clamps to it). */}
      <Sec id="popover" title="Popover, MenuItem, MenuSep">
        <Cell id="kit-popover--static-menu" half cap="menu items (static)">
          <div class="mini-menu gal-static-menu" role="menu" aria-label="Menu" data-ready="1" style={{ width: 240 }}>
            <MenuItem icon="doc" shortcut="⌘N">New file</MenuItem>
            <MenuItem icon="check" selected check>Selected</MenuItem>
            <MenuItem agent icon="sparkles" sub="Ask the agent">Agent</MenuItem>
            <MenuItem disabled icon="lock">Disabled</MenuItem>
            <MenuSep />
            <MenuItem danger icon="trash">Delete</MenuItem>
          </div>
        </Cell>
        <Cell id="kit-popover--menu-item-hover" cap="menu item, hover"><div class="mini-menu gal-static-menu" role="menu" aria-label="Hover" data-ready="1" style={{ width: 200 }}><Force state="hover"><MenuItem icon="doc">Hovered</MenuItem></Force><Force state="focus-visible"><MenuItem icon="doc">Focused</MenuItem></Force></div></Cell>
        <Cell id="kit-popover--anchor" cap="live Popover below"><div class="gal-anchor" data-popover-anchor="" /></Cell>
      </Sec>
      <PopoverAnchored />

      {/* Near the top for the same reason as the popover: the overlay root is placed in page coordinates here. */}
      <Sec id="tooltip" title="Tooltip (hover a button; Tab to one)">
        <Cell id="kit-tooltip--buttons" cap="rest 500 ms, then at once along the row"><IconButton icon="plus" label="Add" shortcut="Mod+K" /><IconButton icon="gear" label="Settings" shortcut="Mod+," /><IconButton icon="x" label="Close" /><IconButton icon="plus" label="Disabled (keeps the OS title)" disabled /></Cell>
        <Cell id="kit-tooltip--open" cap="open, drawn in place"><div class="mini-tooltip gal-static-tip" data-shown="1"><span>Add</span><kbd class="kbd">{formatShortcut("Mod+K")}</kbd></div></Cell>
      </Sec>

      <Sec id="button" title="Button">
        {(["", "primary", "ghost", "danger"] as const).map((k) => (
          <Cell id={`kit-button--${k || "default"}`} col key={k}>
            <div class="gal-stage"><Button kind={k}>Label</Button><Button kind={k} size="sm">Small</Button><Button kind={k} size="lg">Large</Button></div>
            <div class="gal-stage"><Button kind={k} icon="plus">Icon</Button><Button kind={k} disabled>Disabled</Button><Button kind={k} pressed>Pressed</Button></div>
            <div class="gal-stage"><Force state="hover"><Button kind={k}>Hover</Button></Force><Force state="active"><Button kind={k}>Active</Button></Force><Force state="focus-visible"><Button kind={k}>Focus</Button></Force></div>
          </Cell>
        ))}
      </Sec>

      <Sec id="icon-button" title="IconButton">
        <Cell id="kit-icon-button--default"><IconButton icon="plus" label="Add" /><IconButton icon="gear" label="Settings" size={16} /></Cell>
        <Cell id="kit-icon-button--states"><IconButton icon="plus" label="Active" active /><IconButton icon="plus" label="Pressed" pressed /><IconButton icon="plus" label="Disabled" disabled /></Cell>
        <Cell id="kit-icon-button--forced"><Force state="hover"><IconButton icon="plus" label="Hover" /></Force><Force state="focus-visible"><IconButton icon="plus" label="Focus" /></Force><Force state="active"><IconButton icon="plus" label="Press" /></Force></Cell>
        <Cell id="kit-icon-button--swap"><IconSwapButton icon="copy" activeIcon="check" label="Copy" /><IconSwapButton icon="copy" activeIcon="check" label="Copy" active activeLabel="Copied" /></Cell>
      </Sec>

      <Sec id="field" title="Field, TextArea">
        <Cell id="kit-field--default" col><Field label="Name" value="Ada" onInput={noop} width={220} /></Cell>
        <Cell id="kit-field--placeholder" col><Field label="Email" value="" placeholder="you@example.com" hint="We never share it" onInput={noop} width={220} /></Cell>
        <Cell id="kit-field--error" col><Field label="Email" value="nope" error="Enter a valid email" onInput={noop} width={220} /></Cell>
        <Cell id="kit-field--disabled" col><Field label="Locked" value="Read only" disabled onInput={noop} width={220} /></Cell>
        <Cell id="kit-field--icon-mono" col><Field label="Search" value="query" icon="search" mono onInput={noop} width={220} /></Cell>
        <Cell id="kit-field--focus" col><Force state="focus-visible"><Field label="Focused" value="Ada" onInput={noop} width={220} /></Force></Cell>
        <Cell id="kit-field--textarea" col><TextArea label="Notes" value="Two lines\nof text" rows={3} hint="Plain text" /></Cell>
        <Cell id="kit-field--textarea-disabled" col><TextArea label="Notes" value="Locked" disabled rows={2} /></Cell>
      </Sec>

      <Sec id="select" title="Select, Listbox">
        <Cell id="kit-select--default" col><Select label="Letter" value="a" options={OPTIONS} onChange={noop} width={200} /></Cell>
        <Cell id="kit-select--invalid" col><Select label="Letter" value="b" options={OPTIONS} onChange={noop} invalid hint="Pick another" width={200} /></Cell>
        <Cell id="kit-select--disabled" col><Select label="Letter" value="c" options={OPTIONS} onChange={noop} disabled width={200} /></Cell>
        <Cell id="kit-select--focus" col><Force state="focus-visible"><Select label="Focused" value="a" options={OPTIONS} onChange={noop} width={200} /></Force></Cell>
        <Cell id="kit-listbox--default" col><Listbox label="Item" value="a" options={LB_OPTIONS} onChange={noop} width={220} /></Cell>
        <Cell id="kit-listbox--placeholder" col><Listbox label="Item" value="" placeholder="Choose" options={LB_OPTIONS} onChange={noop} width={220} /></Cell>
        <Cell id="kit-listbox--invalid" col><Listbox label="Item" value="b" options={LB_OPTIONS} onChange={noop} invalid width={220} /></Cell>
        <Cell id="kit-listbox--disabled" col><Listbox label="Item" value="a" options={LB_OPTIONS} onChange={noop} disabled width={220} /></Cell>
      </Sec>

      <Sec id="controls" title="Form controls: range, number, date, time, colour, file, textarea, baseline">
        <Cell id="kit-controls--range-rest" col><Range label="Volume" value={40} width={220} /></Cell>
        <Cell id="kit-controls--range-hover" col><Force state="hover"><Range label="Volume" value={40} width={220} /></Force></Cell>
        <Cell id="kit-controls--range-focus" col><Force state="focus-visible"><Range label="Volume" value={40} width={220} /></Force></Cell>
        <Cell id="kit-controls--range-disabled" col><Range label="Volume" value={40} disabled width={220} /></Cell>
        <Cell id="kit-controls--range-invalid" col><Range label="Volume" value={40} invalid width={220} /></Cell>
        <Cell id="kit-controls--number-rest" col><NumberField label="Retries" value={3} min={0} max={9} width={220} /></Cell>
        <Cell id="kit-controls--number-hover" col><Force state="hover"><NumberField label="Retries" value={3} min={0} max={9} width={220} /></Force></Cell>
        <Cell id="kit-controls--number-focus" col><Force state="focus-visible"><NumberField label="Retries" value={3} min={0} max={9} width={220} /></Force></Cell>
        <Cell id="kit-controls--number-disabled" col><NumberField label="Retries" value={3} min={0} max={9} disabled width={220} /></Cell>
        <Cell id="kit-controls--number-invalid" col><NumberField label="Retries" value={3} min={0} max={9} invalid width={220} /></Cell>
        <Cell id="kit-controls--date-rest" col><DateField label="Due" value="2026-12-09" width={220} /></Cell>
        <Cell id="kit-controls--date-hover" col><Force state="hover"><DateField label="Due" value="2026-12-09" width={220} /></Force></Cell>
        <Cell id="kit-controls--date-focus" col><Force state="focus-visible"><DateField label="Due" value="2026-12-09" width={220} /></Force></Cell>
        <Cell id="kit-controls--date-disabled" col><DateField label="Due" value="2026-12-09" disabled width={220} /></Cell>
        <Cell id="kit-controls--date-invalid" col><DateField label="Due" value="2026-12-09" invalid width={220} /></Cell>
        <Cell id="kit-controls--time-rest" col><TimeField label="At" value="09:30" width={220} /></Cell>
        <Cell id="kit-controls--time-hover" col><Force state="hover"><TimeField label="At" value="09:30" width={220} /></Force></Cell>
        <Cell id="kit-controls--time-focus" col><Force state="focus-visible"><TimeField label="At" value="09:30" width={220} /></Force></Cell>
        <Cell id="kit-controls--time-disabled" col><TimeField label="At" value="09:30" disabled width={220} /></Cell>
        <Cell id="kit-controls--time-invalid" col><TimeField label="At" value="09:30" invalid width={220} /></Cell>
        <Cell id="kit-controls--color-rest" col><ColorField label="Accent" value="#3366ff" width={220} /></Cell>
        <Cell id="kit-controls--color-hover" col><Force state="hover"><ColorField label="Accent" value="#3366ff" width={220} /></Force></Cell>
        <Cell id="kit-controls--color-focus" col><Force state="focus-visible"><ColorField label="Accent" value="#3366ff" width={220} /></Force></Cell>
        <Cell id="kit-controls--color-disabled" col><ColorField label="Accent" value="#3366ff" disabled width={220} /></Cell>
        <Cell id="kit-controls--color-invalid" col><ColorField label="Accent" value="#3366ff" invalid width={220} /></Cell>
        <Cell id="kit-controls--file-rest" col><FilePicker label="Attachment" fileNames={[]} width={220} /></Cell>
        <Cell id="kit-controls--file-hover" col><Force state="hover"><FilePicker label="Attachment" fileNames={[]} width={220} /></Force></Cell>
        <Cell id="kit-controls--file-focus" col><Force state="focus-visible"><FilePicker label="Attachment" fileNames={[]} width={220} /></Force></Cell>
        <Cell id="kit-controls--file-disabled" col><FilePicker label="Attachment" fileNames={[]} disabled width={220} /></Cell>
        <Cell id="kit-controls--range-full" col><Range label="Zoom" value={100} max={100} format={(v) => `${v}%`} width={220} /></Cell>
        <Cell id="kit-controls--number-steppers" col><NumberField label="Count" value={4} steppers unit="px" width={220} /></Cell>
        <Cell id="kit-controls--number-empty" col><NumberField label="Count" value={null} placeholder="0" width={220} /></Cell>
        <Cell id="kit-controls--file-chosen" col><FilePicker label="Attachment" fileNames={["quarterly-report-final.pdf"]} width={220} /></Cell>
        <Cell id="kit-controls--textarea-rest" col><TextArea label="Notes" value="No grip, themed scrollbar" rows={3} /></Cell>
        <Cell id="kit-controls--textarea-invalid" col><TextArea label="Notes" value="Bad" invalid rows={2} /></Cell>
        <Cell id="kit-controls--textarea-resizable" col><TextArea label="Notes" value="Themed grip" resizable rows={2} /></Cell>
        <Cell id="kit-controls--raw-select" col><select class="inp" aria-label="Raw select" style={{ width: 200 }}><option>Raw select.inp</option><option>Second</option></select></Cell>
        <Cell id="kit-controls--raw-select-disabled" col><select class="inp" aria-label="Raw select disabled" disabled style={{ width: 200 }}><option>Raw, disabled</option></select></Cell>
        <Cell id="kit-controls--select-popup" col><Select popup label="Themed list" value="a" options={OPTIONS} onChange={noop} width={200} /></Cell>
        <Cell id="kit-controls--raw-native" col><span style={{ display: "inline-flex", gap: 12, alignItems: "center" }}><input type="checkbox" checked aria-label="Raw check" /><input type="radio" checked aria-label="Raw radio" /><input type="range" aria-label="Raw range" /></span></Cell>
        <Cell id="kit-controls--chip-switch" col><span style={{ display: "inline-flex", gap: 12, alignItems: "center" }}><button type="button" class="chip">Raw chip</button><Toggle on label="Switch" /></span></Cell>
      </Sec>

      <Interactive />

      <Sec id="toggle" title="Toggle, Checkbox, Radio">
        <Cell id="kit-toggle--states"><Toggle on label="On" onChange={noop} /><Toggle on={false} label="Off" onChange={noop} /><Toggle on disabled label="Disabled on" onChange={noop} /><Toggle on={false} disabled label="Disabled off" onChange={noop} /></Cell>
        <Cell id="kit-toggle--focus"><Force state="focus-visible"><Toggle on label="Focus" onChange={noop} /></Force><Force state="hover"><Toggle on={false} label="Hover" onChange={noop} /></Force></Cell>
        <Cell id="kit-checkbox--states" col><Checkbox checked label="Checked" onChange={noop} /><Checkbox checked={false} label="Unchecked" sub="With a note" onChange={noop} /><Checkbox checked disabled label="Disabled" onChange={noop} /></Cell>
        <Cell id="kit-radio--states" col><Radio checked label="Selected" name="g" onChange={noop} /><Radio checked={false} label="Other" sub="With a note" name="g" onChange={noop} /><Radio checked={false} disabled label="Disabled" name="g" onChange={noop} /></Cell>
      </Sec>

      <Sec id="tabs" title="Tabs, Segmented, SubNav">
        <Cell id="kit-tabs--default" half><Tabs items={[{ value: "a", label: "Overview" }, { value: "b", label: "Activity" }, { value: "c", label: "Settings" }]} value="a" onChange={noop} label="Sections" /></Cell>
        <Cell id="kit-tabs--selected-last" half><Tabs items={[{ value: "a", label: "Overview" }, { value: "b", label: "Activity" }, { value: "c", label: "Settings" }]} value="c" onChange={noop} label="Sections" /></Cell>
        <Cell id="kit-segmented--default" half><Segmented items={[{ value: "a", label: "Day" }, { value: "b", label: "Week" }, { value: "c", label: "Month" }]} value="b" onChange={noop} label="Range" /></Cell>
        <Cell id="kit-subnav--default" half>
          <div style={{ height: 260, display: "flex" }}>
            <SubNav title="Settings" value="two" onChange={noop} width={220}
              items={[{ group: "General" }, { value: "one", label: "Profile", icon: "user" }, { value: "two", label: "Appearance", icon: "palette", right: 3 }, { group: "Advanced" }, { value: "three", label: "Keys", icon: "key" }]} />
          </div>
        </Cell>
      </Sec>

      <Sec id="dialog" title="Dialog, Sheet, Scrim">
        <Cell id="kit-dialog--default" half><Frame tall><Scrim /><Dialog title="Delete item?" sub="This cannot be undone." width={360} onClose={noop} footer={<><Button kind="ghost">Cancel</Button><Button kind="danger">Delete</Button></>}><div>The item and its history will be removed.</div></Dialog></Frame></Cell>
        <Cell id="kit-dialog--alert" half><Frame tall><Scrim /><Dialog title="Something went wrong" alert width={360} onClose={noop} footer={<Button kind="primary">OK</Button>}><ErrorNote error={{ message: "Could not save", code: "E_SAVE" }} /></Dialog></Frame></Cell>
        <Cell id="kit-sheet--default" half><Frame tall><Sheet title="Details" sub="Item 42" width={300} modal={false} onClose={noop} footer={<Button kind="primary">Done</Button>}><KV rows={[["Name", "Notes"], ["Size", "12 KB"]]} keyWidth={80} /></Sheet></Frame></Cell>
        <Cell id="kit-sheet--scrim" half><Frame tall><Sheet title="Modal sheet" width={300} scrim onClose={noop}><div>Behind a scrim.</div></Sheet></Frame></Cell>
        <Cell id="kit-scrim--light" half><Frame short><Scrim dark={false} /></Frame></Cell>
      </Sec>

      <Sec id="badges" title="Pill, Badge, Kbd, Dot, Spinner, Locked">
        {(["neutral", "ok", "agent", "warn", "danger", "progress", "private", "ink"] as const).map((k) => (
          <Cell id={`kit-badges--${k}`} key={k}><Pill kind={k}>{k}</Pill><Pill kind={k} dot>dot</Pill><Badge kind={k}>3</Badge></Cell>
        ))}
        <Cell id="kit-badges--pill-icon"><Pill kind="ok" icon="check">With icon</Pill></Cell>
        <Cell id="kit-badges--kbd"><Kbd>⌘</Kbd><Kbd>K</Kbd></Cell>
        <Cell id="kit-badges--dot-spinner"><Dot /><Dot color="var(--danger)" size={10} /><Spinner /><Spinner size={18} color="var(--ok)" /></Cell>
        <Cell id="kit-badges--locked"><Locked /></Cell>
      </Sec>

      <Sec id="identity" title="Avatar, Who, Tile, Icon, AppIcon, SvgIcon, BotAvatar">
        <Cell id="kit-identity--avatar"><Avatar name="Ada Lovelace" /><Avatar name="Grace Hopper" size={32} /><Avatar name="Alan Turing" size={40} color="var(--agent)" /></Cell>
        <Cell id="kit-identity--who" col><Who name="Ada Lovelace" sub="Owner" /><Who name="Grace Hopper" size={32} /></Cell>
        <Cell id="kit-identity--tile"><Tile icon="doc" /><Tile icon="gear" size={36} radius={12} bg="var(--wash)" /><Tile svg='<circle cx="8" cy="8" r="5" fill="currentColor"/>' /></Cell>
        <Cell id="kit-identity--icons"><Icon name="check" /><Icon name="plus" size={24} stroke={2} /><Icon name="doc" color="var(--agent)" /><SvgIcon svg='<path d="M2 8h12" stroke="currentColor"/>' /></Cell>
        <Cell id="kit-identity--appicon"><AppIcon src="data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16'%3E%3Crect width='16' height='16' rx='4' fill='%234a7cff'/%3E%3C/svg%3E" size={24} /><AppIcon src="" size={24} /></Cell>
        {BOT_AVATAR_STATES.map((s) => (
          <Cell id={`kit-identity--bot-${s}`} key={s}><BotAvatar seed="mini-bot" state={s} size="lg" /><BotAvatar seed="mini-bot" state={s} size="sm" /></Cell>
        ))}
        <Cell id="kit-identity--bot-sizes" wide>{(Object.keys(BOT_AVATAR_SIZES) as (keyof typeof BOT_AVATAR_SIZES)[]).map((s) => <BotAvatar key={s} seed="size-test" size={s} glyph="B" />)}</Cell>
      </Sec>

      <Sec id="layout" title="Card, Section, SettingRow, PageHead, Table, KV, Empty, Skeleton, ErrorNote">
        <Cell id="kit-layout--card" col><Card>Plain card</Card><Card selected>Selected card</Card><Card onClick={noop}>Clickable card</Card></Cell>
        <Cell id="kit-layout--card-hover" col><Force state="hover"><Card onClick={noop}>Hover</Card></Force><Force state="focus-visible"><Card onClick={noop}>Focus</Card></Force></Cell>
        <Cell id="kit-layout--section" half><Section title="Section" sub="A short description" right={<Button size="sm">Action</Button>}><SettingRow first title="Row one" sub="With a description" control={<Toggle on onChange={noop} label="One" />} /><SettingRow title="Row two" control={<Select value="a" options={OPTIONS} onChange={noop} ariaLabel="Two" width={120} />} /></Section></Cell>
        <Cell id="kit-layout--pagehead" half><PageHead title="Page title" sub="Subtitle" icon="doc" count="12" right={<Button kind="primary">New</Button>} /></Cell>
        <Cell id="kit-layout--table" half><Table<{ n: string; q: number }> label="Orders" columns={[{ key: "n", title: "Name", render: (r) => r.n }, { key: "q", title: "Qty", align: "right", width: 80, render: (r) => r.q }]} rows={[{ n: "Pens", q: 12 }, { n: "Ink", q: 3 }, { n: "Paper", q: 40 }]} selected={(r) => r.n === "Ink"} onRowClick={noop} /></Cell>
        <Cell id="kit-layout--table-compact" half><Table<{ n: string }> compact columns={[{ key: "n", title: "Name", render: (r) => r.n }]} rows={[]} empty="No rows" /></Cell>
        <Cell id="kit-layout--kv" half><KV rows={[["Name", "Notes"], ["Owner", "Ada"], ["Created", "Jan 15"]]} /></Cell>
        <Cell id="kit-layout--empty" half><Empty icon="inbox" title="Nothing here" sub="Items you add show up here" action={<Button>Add item</Button>} /></Cell>
        <Cell id="kit-layout--skeleton" col><Skeleton /><Skeleton width={120} height={14} radius={7} /></Cell>
        <Cell id="kit-layout--errornote" col><ErrorNote error="Plain message" /><ErrorNote error={{ message: "With a code", code: "E_CODE" }} /></Cell>
        <Cell id="kit-layout--toast" half><Toast text="Saved" sub="Just now" onDismiss={noop} /><Toast text="Moved to trash" action="Undo" onAction={noop} icon="trash" /></Cell>
      </Sec>

      <Sec id="data" title="Stat, Ticks, StepsBar, SegBar, HeatGrid, Bars, Ring, ProgressRing, Stepper">
        <Cell id="kit-data--stat"><Stat n="42" unit="%" label="Done" /><Stat n="7" label="Open" size={22} /></Cell>
        <Cell id="kit-data--ticks" col><Ticks done={3} total={6} current={3} /><Ticks done={6} total={6} /><StepsBar done={2} total={5} current={2} /></Cell>
        <Cell id="kit-data--segbar" col><SegBar parts={[[5, "var(--ok)"], [3, "var(--warn)"], [2, "var(--danger)"]]} /></Cell>
        <Cell id="kit-data--heatgrid"><HeatGrid days={[0, 1, 2, 3, 4, 3, 2, 1, 0, 2, 4, 4, 1, 0, 3, 2, 1, 4, 3, 2, 0, 1]} /></Cell>
        <Cell id="kit-data--bars"><Bars values={[3, 6, 4, 9, 5, 7]} highlight={3} /></Cell>
        <Cell id="kit-data--ring"><Ring value={7} max={10} label="7 of 10" /><Ring value={10} max={10} size={40} stroke={4} center={false} /></Cell>
        <Cell id="kit-data--progress-ring"><ProgressRing done={0} total={5} /><ProgressRing done={3} total={5} /><ProgressRing done={5} total={5} /></Cell>
        <Cell id="kit-data--stepper" wide><Stepper steps={["Account", "Workspace", "Invite", "Done"]} current={1} /></Cell>
        <Cell id="kit-data--stepper-vertical" half><Stepper steps={[{ label: "Account" }, { label: "Workspace" }, { label: "Invite" }]} current={2} orientation="vertical" /></Cell>
        <Cell id="kit-data--stepper-marks" half><Stepper steps={["One", "Two", "Three"]} current={0} labels={false} /></Cell>
      </Sec>

      <Sec id="presence" title="Thinking, Breath, Shimmer, NeedsRing, ProgressLine, AgentStatus, ConnectionPill">
        <Cell id="kit-presence--thinking"><Thinking /><Thinking label="Reading" color="var(--ok)" /></Cell>
        <Cell id="kit-presence--breath"><Breath /><Breath still size={10} /></Cell>
        <Cell id="kit-presence--shimmer"><Shimmer>Working on it</Shimmer></Cell>
        <Cell id="kit-presence--needsring"><NeedsRing><Pill kind="warn">Needs you</Pill></NeedsRing><NeedsRing on={false}><Pill>Off</Pill></NeedsRing></Cell>
        <Cell id="kit-presence--progressline" col><ProgressLine value={0.6} /><ProgressLine /></Cell>
        {(["working", "thinking", "idle", "needs", "blocked", "offline", "done"] as const).map((s) => (
          <Cell id={`kit-presence--agent-${s}`} key={s}><AgentStatus state={s} progress={s === "working" ? 0.4 : undefined} showProgress={s === "working"} /></Cell>
        ))}
        <Cell id="kit-presence--connection" col><ConnectionPill state="live" latencyMs={42} /><ConnectionPill state="reconnecting" /><ConnectionPill state="offline" note="Saved on this device" /></Cell>
      </Sec>

      <Sec id="state-panel" title="StatePanel, ToastStack, CodeInput">
        {(["loading", "empty", "error", "offline"] as const).map((k) => (
          <Cell id={`kit-state-panel--${k}`} half key={k}><StatePanel kind={k} title={`Title (${k})`} message="One line saying what happened." action={{ label: "Try again", onClick: noop }} /></Cell>
        ))}
        <Cell id="kit-code-input--default" half col><CodeInput label="Pairing code" length={6} value="123" /></Cell>
        <Cell id="kit-code-input--error" half col><CodeInput label="Pairing code" length={6} value="123456" error="That code did not match" /></Cell>
        <Cell id="kit-code-input--valid" half col><CodeInput label="Pairing code" length={6} value="123456" valid /></Cell>
        <Cell id="kit-code-input--disabled" half col><CodeInput label="Pairing code" alphabet="alphanumeric" length={4} value="A1" disabled /></Cell>
        <Cell id="kit-toast-stack--default" wide>
          <div style={{ position: "relative", height: 170, width: "100%", transform: "translateZ(0)" }}>
            <ToastStack onDismiss={noop} items={[{ id: 1, text: "Saved", kind: "ok", icon: "check" }, { id: 2, text: "Agent needs you", sub: "Approve the plan", kind: "needs", attention: true, actions: [{ label: "Review", kind: "primary", run: noop }] }]} />
          </div>
        </Cell>
      </Sec>

      <Sec id="tactile" title="ModelEffortSelector, MetricExplainer, RewindScrubber, SetupChecklistCard">
        <Cell id="kit-tactile--model" col><ModelEffortSelector models={[{ id: "m1", label: "Model One", sub: "Fast" }, { id: "m2", label: "Model Two", group: "Large" }, { id: "m3", label: "Model Three", disabled: true, reason: "Not on your plan" }]} model="m1" onModelChange={noop} effort="high" onEffortChange={noop} /></Cell>
        <Cell id="kit-tactile--model-disabled" col><ModelEffortSelector models={[{ id: "m1", label: "Model One" }]} model="m1" onModelChange={noop} effort="low" onEffortChange={noop} disabled /></Cell>
        <Cell id="kit-tactile--metric" col><MetricExplainer label="Latency" value="120" unit="ms" status="ok" trend="down" breakdown={[{ label: "Network", value: "80 ms", share: 0.66 }, { label: "Render", value: "40 ms", share: 0.34 }]} note="Median over the last hour" /></Cell>
        <Cell id="kit-tactile--metric-compact" col><MetricExplainer label="Errors" value="7" status="danger" trend="up" compact /></Cell>
        <Cell id="kit-tactile--rewind" half col><RewindScrubber now={FIXED_NOW} value="r2" onRestore={noop} items={[{ id: "r1", label: "Draft", ts: FIXED_NOW - 90 * MIN }, { id: "r2", label: "Edit", ts: FIXED_NOW - 30 * MIN, summary: "Changed the title" }, { id: "r3", label: "Now", ts: FIXED_NOW - MIN }]} /></Cell>
        <Cell id="kit-tactile--checklist" half col><SetupChecklistCard onDismiss={noop} items={[{ id: "a", title: "Create a workspace", done: true }, { id: "b", title: "Invite a teammate", detail: "Share a link", done: false, actionLabel: "Invite", onAction: noop }, { id: "c", title: "Connect a model", done: false }]} /></Cell>
      </Sec>

      <Sec id="collab" title="PresenceStack, CollabStatusPill, PeerSelection, PeerCursor, CollabFieldLock">
        <Cell id="kit-collab--stack" half><PresenceStack peers={PEERS} max={4} onOverflow={noop} /></Cell>
        <Cell id="kit-collab--stack-few" half><PresenceStack peers={PEERS.slice(0, 2)} /></Cell>
        <Cell id="kit-collab--pill-edit" half><CollabStatusPill scope={scope("workspace", "developer", true)} peers={PEERS.slice(0, 3)} status="live" /></Cell>
        <Cell id="kit-collab--pill-readonly" half><CollabStatusPill scope={scope("project", "viewer", false)} peers={PEERS.slice(0, 2)} status="live" askWhom="Ada" onFork={noop} /></Cell>
        <Cell id="kit-collab--pill-personal" half><CollabStatusPill scope={scope("personal", "owner", true)} compact /></Cell>
        <Cell id="kit-collab--pill-waiting" half><CollabStatusPill scope={scope("workspace", "member", true)} status="offline" waiting={3} /></Cell>
        <Cell id="kit-collab--pill-offline" half><CollabStatusPill scope={scope("workspace", "member", true)} status="offline" personalCopy onPersonalCopy={noop} /></Cell>
        <Cell id="kit-collab--selection" half col><PeerSelection peer={PEERS[0]!} editing block><div style={{ padding: 8 }}>Edited block</div></PeerSelection><PeerSelection peer={PEERS[1]!}><span>Selected text</span></PeerSelection></Cell>
        <Cell id="kit-collab--cursor" half><div style={{ position: "relative", height: 60, width: 220 }}><PeerCursor peer={PEERS[1]!} x={40} y={14} /></div></Cell>
        <Cell id="kit-collab--fieldlock" half><CollabFieldLock peers={PEERS} field="title"><Field label="Title" value="Locked by Ada" onInput={noop} width={200} /></CollabFieldLock></Cell>
      </Sec>

      <Sec id="live" title="LiveBar, LivePeople">
        <Cell id="kit-live--bar-host" wide><LiveBar session={liveSession("live", true)} now={FIXED_NOW} onPeople={noop} /></Cell>
        <Cell id="kit-live--bar-guest" wide><LiveBar session={liveSession("live", false, false)} now={FIXED_NOW} /></Cell>
        <Cell id="kit-live--bar-ended" wide><LiveBar session={liveSession("ended", true)} now={FIXED_NOW} showEnded /></Cell>
        <Cell id="kit-live--people" half col><LivePeople session={liveSession("live", true)} focusLabel={(id) => (id === "notes" ? "Notes" : null)} /></Cell>
      </Sec>

      <Sec id="widgets" title="WidgetCard, WidgetBody, WidgetSummary, WidgetDetail, and bodies">
        {(["s", "m", "l", "xl"] as const).map((s) => (
          <Cell id={`kit-widgets--card-${s}`} half key={s}><WidgetCard size={s} title="Today" icon={<Icon name="check" />} data={WG_LIST} now={FIXED_NOW} /></Cell>
        ))}
        <Cell id="kit-widgets--card-dark" half><WidgetCard size="m" title="Revenue" style={{ mode: "dark" }} data={WG_METRIC} now={FIXED_NOW} /></Cell>
        <Cell id="kit-widgets--card-tint" half><WidgetCard size="m" title="Quota" style={{ tint: "ok" }} data={WG_PROGRESS} now={FIXED_NOW} /></Cell>
        <Cell id="kit-widgets--card-chart" half><WidgetCard size="l" title="Visits" data={WG_CHART} now={FIXED_NOW} /></Cell>
        <Cell id="kit-widgets--card-table" half><WidgetCard size="l" title="Orders" data={WG_TABLE} now={FIXED_NOW} /></Cell>
        <Cell id="kit-widgets--card-empty" half><WidgetCard size="m" title="Inbox" data={WG_EMPTY} now={FIXED_NOW} /></Cell>
        <Cell id="kit-widgets--card-markdown" half><WidgetCard size="m" title="Note" data={WG_MD} now={FIXED_NOW} slots={{ markdown: (s) => <p>{s}</p> }} /></Cell>
        <Cell id="kit-widgets--card-skeleton" half><WidgetCard size="m" title="Loading" body={<WidgetSkeleton />} /></Cell>
        <Cell id="kit-widgets--card-state" half><WidgetCard size="m" title="Offline" body={<GlanceBody text="Last seen 5 minutes ago" icon="clock" />} footer={<WidgetStateLine text="Out of date" action={{ label: "Retry", onClick: noop }} />} /></Cell>
        <Cell id="kit-widgets--body" half col><WidgetBody data={WG_METRIC} size="m" now={FIXED_NOW} /></Cell>
        <Cell id="kit-widgets--summary" half col><WidgetSummary data={WG_PROGRESS} size="l" now={FIXED_NOW} /></Cell>
        <Cell id="kit-widgets--detail" half col><WidgetDetail data={WG_LIST} size="xl" now={FIXED_NOW} /></Cell>
        <Cell id="kit-widgets--redacted" half col><RedactedBody lines={[{ text: "A hidden line" }, {}, {}]} note="Hidden by your organisation" /></Cell>
        <Cell id="kit-widgets--hidden" half col><HiddenBody text="This widget is hidden" /></Cell>
        <Cell id="kit-widgets--state-line" half col><WidgetStateLine tone="danger" text="Could not refresh" role="alert" /><WidgetStateLine tone="muted" text="Updated 5 minutes ago" /></Cell>
      </Sec>

      <Sec id="parts-banner" title="Banner">
        {(["info", "ok", "warn", "danger"] as const).map((t) => (
          <Cell id={`kit-parts-banner--${t}`} wide key={t}><Banner tone={t} title="Heads up" action={<Button size="sm">Review</Button>} onDismiss={noop}>Three files changed while you were away.</Banner></Cell>
        ))}
        <Cell id="kit-parts-banner--bleed" wide><Banner tone="warn" layout="bleed">You are offline. Changes will sync later.</Banner></Cell>
      </Sec>

      <Sec id="parts-chip" title="Chip, ChipGroup">
        <Cell id="kit-parts-chip--tones" wide><ChipGroup label="Tones">
          {(["neutral", "ok", "agent", "warn", "danger", "progress", "private"] as const).map((t) => <Chip tone={t} key={t}>{t}</Chip>)}
        </ChipGroup></Cell>
        <Cell id="kit-parts-chip--sizes"><Chip size="sm">Small</Chip><Chip size="md">Medium</Chip></Cell>
        <Cell id="kit-parts-chip--interactive" wide><ChipGroup label="Interactive"><Chip onClick={noop}>Action</Chip><Chip pressed={false} onClick={noop}>Toggle off</Chip><Chip pressed onClick={noop}>Toggle on</Chip><Chip tone="ok" onClick={noop}>Toned</Chip><Chip onRemove={noop}>Removable</Chip></ChipGroup></Cell>
      </Sec>

      <Sec id="parts-empty" title="EmptyPanel">
        <Cell id="kit-parts-empty--full" half col><EmptyPanel title="No notes yet" body="Notes you write show up here." icon="doc" action={{ label: "New note", onClick: noop }} /></Cell>
        <Cell id="kit-parts-empty--compact" half col><EmptyPanel size="compact" title="Nothing matches" body="Try another word." /></Cell>
        <Cell id="kit-parts-empty--inline" half col><EmptyPanel size="inline" title="No items" /></Cell>
        <Cell id="kit-parts-empty--error" half col><EmptyPanel kind="error" title="Couldn't load" body="Check your connection." /></Cell>
      </Sec>

      <Sec id="parts-side-head" title="SideHead">
        <Cell id="kit-parts-side-head--plain"><SideHead title="Pinned" /></Cell>
        <Cell id="kit-parts-side-head--open"><SideHead title="Billing" icon="folder" count={3} open onToggle={noop} /></Cell>
        <Cell id="kit-parts-side-head--folded"><SideHead title="Billing" icon="folder" count={3} open={false} onToggle={noop} /></Cell>
        <Cell id="kit-parts-side-head--attention"><SideHead title="Needs you" count={2} tone="attention" /></Cell>
      </Sec>

      <Sec id="parts-link" title="LinkButton, ButtonLink">
        {(["accent", "muted", "danger", "inherit"] as const).map((t) => (
          <Cell id={`kit-parts-link--${t}`} key={t}><LinkButton tone={t} onClick={noop}>Show details</LinkButton></Cell>
        ))}
        <Cell id="kit-parts-link--icon"><LinkButton icon="plus" onClick={noop}>Add</LinkButton></Cell>
        <Cell id="kit-parts-link--hover"><Force state="hover"><LinkButton underline="hover" onClick={noop}>Hovered</LinkButton></Force></Cell>
        <Cell id="kit-parts-link--focus"><Force state="focus-visible"><LinkButton onClick={noop}>Focused</LinkButton></Force></Cell>
        <Cell id="kit-parts-link--disabled"><LinkButton disabled onClick={noop}>Disabled</LinkButton></Cell>
        <Cell id="kit-parts-link--anchor"><ButtonLink href="#docs">Open docs</ButtonLink></Cell>
      </Sec>

      <Sec id="parts-toolbar" title="Toolbar, ToolbarButton, ToolbarGroup">
        <Cell id="kit-parts-toolbar--horizontal" wide><Toolbar label="Format">
          <ToolbarButton icon="plus" label="Add" />
          <ToolbarSeparator />
          <ToolbarGroup label="View"><ToolbarButton icon="check" label="Done" /><ToolbarButton icon="trash" label="Delete" kind="danger" /></ToolbarGroup>
        </Toolbar></Cell>
        <Cell id="kit-parts-toolbar--surface" wide><Toolbar label="Actions" surface><ToolbarButton icon="plus" label="Add" /><ToolbarButton icon="check" label="Done" kind="primary" /></Toolbar></Cell>
      </Sec>

      <Sec id="parts-listrow" title="ListRow">
        <Cell id="kit-parts-listrow--plain" half col><ListRow title="Launch plan" sub="Edited 5 minutes ago" icon="doc" meta="3 KB" /></Cell>
        <Cell id="kit-parts-listrow--button" half col><ListRow title="Open inbox" onClick={noop} icon="check" /></Cell>
        <Cell id="kit-parts-listrow--selected" half col><ListRow title="Selected row" onClick={noop} selected /></Cell>
        <Cell id="kit-parts-listrow--link" half col><ListRow title="Docs" sub="Link row" href="#docs" /></Cell>
      </Sec>

      <Sec id="parts-marks" title="PaneMark, PermissionMark, BecauseLine">
        {(["you", "agent", "guest", "private"] as const).map((o) => (
          <Cell id={`kit-parts-marks--pane-${o}`} key={o}><PaneMark label="Notes" owner={o} /></Cell>
        ))}
        {(["lit", "dim", "held", "wait"] as const).map((s) => (
          <Cell id={`kit-parts-marks--pane-state-${s}`} key={s}><PaneMark label="Notes" owner="agent" state={s} /></Cell>
        ))}
        {(["granted", "once", "limited", "denied", "expiring"] as const).map((s) => (
          <Cell id={`kit-parts-marks--perm-${s}`} key={s}><PermissionMark state={s} label="Camera" /></Cell>
        ))}
        {(["you", "work", "agent", "org"] as const).map((s) => (
          <Cell id={`kit-parts-marks--because-${s}`} half key={s}><BecauseLine source={s}>Dana asked twice and your calendar is free.</BecauseLine></Cell>
        ))}
      </Sec>

      <Sec id="parts-cards" title="ApprovalCard, FailureCard">
        {(["low", "medium", "high"] as const).map((r) => (
          <Cell id={`kit-parts-cards--approval-${r}`} half col key={r}><ApprovalCard who="agent" source="Mini" title="Move 12 files to Archive" because="Because you asked it to tidy the launch folder." what="Move 12 files" where="Files, Atlas folder" cost="Free" undo="Undo for 30 days" alwaysScope="this folder" risk={r} onDecide={noop} /></Cell>
        ))}
        <Cell id="kit-parts-cards--approval-guest" half col><ApprovalCard who="guest" source="Dana" title="Read the Q3 sheet" kind="read" what="Read one sheet" where="Sheets, Q3" cost="Free" undo="Nothing to undo" undoState="readonly" onDecide={noop} /></Cell>
        {(["error", "warn", "blocked"] as const).map((t) => (
          <Cell id={`kit-parts-cards--failure-${t}`} half col key={t}><FailureCard tone={t} title="Can't reach the server" happened="Your connection dropped at 3:12 PM." safe="Your edits are kept here and will sync." todo="Check the Wi-Fi, then press Retry." /></Cell>
        ))}
      </Sec>
    </div>
  );
}

/** The real Popover, portaled to the overlay root. gallery.css makes that root the containing block of fixed children, so
 *  x and y are page coordinates; they point at the empty anchor cell of the first section. */
function PopoverAnchored() {
  return (
    <Popover x={822} y={74} width={220} label="Gallery popover">
      <MenuItem icon="doc">First</MenuItem>
      <MenuItem icon="check" selected check>Second</MenuItem>
      <MenuSep />
      <MenuItem danger icon="trash">Third</MenuItem>
    </Popover>
  );
}

render(<App />, document.getElementById("root")!);

// Ready when fonts are loaded and two frames have painted, so the capture never races layout.
void (async () => {
  await document.fonts.ready;
  await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  (document.activeElement as HTMLElement | null)?.blur?.();
  (window as unknown as { __ready: boolean }).__ready = true;
})();
