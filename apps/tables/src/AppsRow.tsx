// One record in a view over several apps: which app it is from, its name, and how far it is, who has it and when it is due. The name opens
// it in its app; each of the other three changes it there. Where it can't be changed they are words, not buttons.
import { AppIcon, Avatar, Button, DateField, DateTimeField, Field, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { type AppFieldValue, mini } from "@mini/sdk";
import { useState } from "preact/hooks";
import type { Fields } from "./appsSource";
import { dayAfter, dayValue, dayWords, isLate, plainName, type Role, type Row, statusChoices, upper } from "./appsModel";
import { Chip } from "./views/Chip";

export const appIcon = (app: string): string => `${mini.hostUrl.replace(/\/+$/, "")}/api/v1/apps/${encodeURIComponent(app)}/icon`;
export type Asked = { row: Row; role: Role; at: { x: number; y: number }; from: HTMLElement };
const WIDTH: Record<Role, number> = { status: 220, who: 260, date: 260 };

export function AppsRow({ row, day, hue, mayChange, onOpen, onAsk, asked }: { row: Row; /** Today. */ day: string; hue: (label: string) => number | null; mayChange: boolean; onOpen: () => void; onAsk: (a: Asked) => void; asked?: Role }) {
  const { status, who, roles, kind } = row, late = isLate(row, day), when = row.day ? `${dayWords(row.day, day)}${row.time ? `, ${row.time}` : ""}` : "";
  const cell = (role: Role, name: string, value: string, shown: preact.ComponentChildren) => {
    const f = roles[role];
    if (!f) return <span class={`ap-cell ap-${role}`} />;
    if (!mayChange || f.fixed) return <span class={`ap-cell ap-${role}`} data-late={role === "date" && late ? "" : undefined} title={row.locked && !f.fixed ? "Somebody else added this. You can change the ones you added." : undefined}><span class="sr-only">{name}: </span>{value ? shown : <span class="ap-none"><span aria-hidden="true">–</span><span class="sr-only">none</span></span>}</span>;
    return (
      <button type="button" class={`ap-cell ap-${role}`} data-col={role} data-empty={value ? undefined : ""} data-late={role === "date" && late ? "" : undefined} aria-haspopup={role === "status" ? "menu" : "dialog"} aria-expanded={asked === role} aria-label={`${name}: ${value || "none"}${role === "date" && late ? ", late" : ""}. Change it`} title={`Change ${f.words}`}
        onClick={(e) => { const el = e.currentTarget, r = el.getBoundingClientRect(); onAsk({ row, role, from: el, at: { x: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH[role] - 8)), y: r.bottom + 4 } }); }}>
        {value ? shown : <span class="ap-add"><Icon name="plus" size={12} />{role === "status" ? upper(f.words) : role === "who" ? "Who" : "Date"}</span>}
      </button>
    );
  };
  return (
    <li class="ap-row" data-flip-key={row.key} data-done={status.done ? "" : undefined}>
      <button type="button" class="ap-open" data-col="open" onClick={onOpen} title={`Open in ${kind.appName}`}>
        <AppIcon src={appIcon(kind.app)} size={18} fallback="grid" />
        <span class="ap-title" data-cut-tip="">{row.title}</span>
        <span class="ap-app" data-cut-tip="">{kind.appName}</span>
      </button>
      {cell("status", roles.status ? upper(roles.status.words) : "", status.label, <Chip hue={hue(status.key)}>{status.label}</Chip>)}
      {cell("who", roles.who ? upper(roles.who.words) : "", who, <><span aria-hidden="true"><Avatar name={who} size={18} /></span><span class="ap-word" data-cut-tip="">{who}</span></>)}
      {cell("date", roles.date ? upper(roles.date.words) : "", when, <span class="ap-word num">{late && <Icon name="clock" size={12} />}{when}</span>)}
    </li>
  );
}

/** What a press on one of the three opens: the steps its app has, the team's names, or a day. */
export function Change({ asked, day, names, me, onSet, onClose }: { asked: Asked; day: string; names: readonly string[]; me: string; onSet: (fields: Fields, says: string) => void; onClose: () => void }) {
  const { row, role, at, from } = asked, f = row.roles[role];
  if (!f) return null;
  const set = (value: AppFieldValue, says: string) => { onClose(); onSet({ [f.name]: value }, says); };
  if (role === "status") {
    const many = statusChoices(f, day);
    return <Popover x={at.x} y={at.y} width={WIDTH.status} from={from} label={`${upper(f.words)} of ${row.title}`} onClose={onClose}>
      {many.map((c) => <MenuItem key={c.label} check={c.label === row.status.label} onClick={() => (c.label === row.status.label ? onClose() : set(c.value, `“${row.title}” is ${c.label} now`))}>{c.label}</MenuItem>)}
    </Popover>;
  }
  return <Popover role="dialog" x={at.x} y={at.y} width={WIDTH[role]} from={from} label={`${upper(f.words)} of ${row.title}`} onClose={onClose}>
    {role === "who" ? <Names {...{ row, names, me }} required={f.required} label={upper(f.words)} onPick={(name) => set(name, name ? `“${row.title}” is with ${plainName(name) === plainName(me) ? "you" : name} now` : `Nobody has “${row.title}” now`)} />
      : <Day {...{ row, day }} timed={f.type === "datetime"} required={f.required} label={upper(f.words)} onPick={(d, t) => set(dayValue(f, d, t), d ? `“${row.title}” is for ${dayWords(d, day).toLowerCase().replace(/^\w{3} /, (w) => upper(w))} now` : `“${row.title}” has no date now`)} />}
  </Popover>;
}

const SOME = 7;
function Names({ row, names, me, required, label, onPick }: { row: Row; names: readonly string[]; me: string; required?: boolean; label: string; onPick: (name: string) => void }) {
  const [typed, setTyped] = useState(""), wanted = plainName(typed), mine = plainName(me);
  const fits = names.filter((n) => plainName(n) !== mine && plainName(n).includes(wanted)), exact = [me, ...names].some((n) => plainName(n) === wanted), own = !!mine && mine.includes(wanted);
  const go = () => { const one = own && mine === wanted ? me : fits.find((n) => plainName(n) === wanted) ?? typed.trim().replace(/\s+/g, " "); if (one) onPick(one); };
  return <div class="ap-pick">
    <Field label={label} value={typed} onInput={(v) => setTyped(v.slice(0, 80))} onEnter={go} placeholder="Type a name" autoFocus />
    <div class="ap-names" role="menu" aria-label="Names">
      {own && <MenuItem check={plainName(row.who) === mine} onClick={() => onPick(me)}>{me} (you)</MenuItem>}
      {fits.slice(0, SOME).map((n) => <MenuItem key={n} check={plainName(n) === plainName(row.who)} onClick={() => onPick(n)}>{n}</MenuItem>)}
      {wanted && !exact && <MenuItem icon="plus" onClick={go}>Put “{typed.trim()}”</MenuItem>}
      {row.who && !required && !wanted && <><MenuSep /><MenuItem icon="x" onClick={() => onPick("")}>Nobody</MenuItem></>}
    </div>
  </div>;
}

function Day({ row, day, timed, required, label, onPick }: { row: Row; day: string; timed: boolean; required?: boolean; label: string; onPick: (day: string, time: string) => void }) {
  const was = row.day ? (timed ? `${row.day}T${row.time || "09:00"}` : row.day) : "", [value, setValue] = useState(was);
  const go = () => { const [d = "", t = ""] = value.split("T"); if (d && value !== was) onPick(d, t.slice(0, 5)); };
  const soon = [["Today", day], ["Tomorrow", dayAfter(day, 1)], ["In a week", dayAfter(day, 7)]] as const;
  return <form class="ap-pick" onSubmit={(e) => { e.preventDefault(); go(); }}>
    {timed ? <DateTimeField label={label} value={value} onInput={setValue} /> : <DateField label={label} value={value} onInput={setValue} />}
    <div class="ap-days">{soon.map(([words, d]) => <Button key={d} size="sm" onClick={() => onPick(d, row.time)}>{words}</Button>)}</div>
    <div class="ap-days ap-do">{row.day && !required ? <Button size="sm" kind="ghost" onClick={() => onPick("", "")}>No date</Button> : <span />}<Button size="sm" kind="primary" type="submit" disabled={!value || value === was}>Set the date</Button></div>
  </form>;
}
