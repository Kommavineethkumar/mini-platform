// Saved groups: the page where one is made or changed, and the line over the list while one is shown. The page asks for a few
// things a card can hold and says at once who fits; none of it is kept before Save. The rules are in core/groups.ts.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, EmptyPanel, ErrorNote, Field, IconButton, MenuItem, MenuSep, Popover, Segmented, Select } from "@mini/kit";
import { explain } from "../client";
import { inGroup, nameFor, PLAIN, PLAIN_WORDS, rulesSaid, sameGroupName } from "../core/groups";
import { compareNames, fold } from "../core/keys";
import { type Company, companyKey } from "../core/order";
import { type Contact, type GroupDraft, LIMITS, type Rule, type SavedGroup } from "../types";
import { WRONG_ID } from "./PersonFields";
import { Face } from "./Photo";
import { type CopyKind, namesInSight, oneEach } from "./several";
import { peopleSaid, shownName, tagsOf } from "./words";
import "./several.css";
import "./views.css";

/** A group being made or changed. `id`: the one it takes the place of. */
export type GroupForm = GroupDraft & { id?: string };
export const NEW_GROUP: GroupForm = { name: "", rules: [] };
const TAGS = 8, FACES = 7, NAMES = 12;

const wordOf = (rules: readonly Rule[], kind: "company" | "place"): string => { const r = rules.find((x) => x.kind === kind); return r && "value" in r ? r.value : ""; };

export interface GroupPageProps {
  start: GroupForm;
  /** `start` was left once without being saved. */
  unsaved?: boolean;
  people: Contact[];
  today: string;
  companies: ReadonlyMap<string, Company>;
  /** Every saved group: two of them cannot have one name. */
  groups: SavedGroup[];
  back?: ComponentChildren;
  onSave: (group: GroupForm) => Promise<void>;
  onClose: () => void;
  /** The page went while there was something on it that was not saved. */
  onLeft: (form: GroupForm) => void;
}

export function GroupPage({ start, unsaved = false, people, today, companies, groups, back, onSave, onClose, onLeft }: GroupPageProps) {
  const [form, setForm] = useState(start);
  const [allTags, setAllTags] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; name?: true } | null>(null);
  const page = useRef<HTMLDivElement>(null);
  /** What is on the page and not saved, for the moment it goes. */
  const left = useRef<{ form: GroupForm | null; tell: (form: GroupForm) => void }>({ form: unsaved ? start : null, tell: onLeft });
  left.current.tell = onLeft;
  useEffect(() => () => { const { form: open, tell } = left.current; if (open?.rules.length && (unsaved || JSON.stringify(open) !== JSON.stringify(start))) tell(open); }, []);
  // The menu it was opened from gives focus back to its button first.
  useEffect(() => { const f = requestAnimationFrame(() => page.current?.querySelector<HTMLElement>(".pp-group-form :is(button, select, input)")?.focus()); return () => cancelAnimationFrame(f); }, []);

  const { rules, any } = form;
  const put = (next: GroupForm) => { left.current.form = next; setError(null); setForm(next); };
  const setRules = (next: Rule[]) => put({ ...form, rules: next });
  const word = (kind: "company" | "place", value: string) => setRules([...rules.filter((r) => r.kind !== kind), ...(value.trim() ? [{ kind, value }] : [])]);

  /** Tags in use, the most used first, and one of the group that no card has any more: it can be taken off here. */
  const tags = useMemo(() => {
    const used = tagsOf(people).map((t) => t.tag), kept = start.rules.flatMap((r) => (r.kind === "tag" ? [r.value] : [])).filter((t) => !used.some((u) => fold(u) === fold(t)));
    return [...kept, ...used.filter((t, i) => used.findIndex((u) => fold(u) === fold(t)) === i)];
  }, [people, start]);
  const tagOn = (tag: string) => rules.some((r) => r.kind === "tag" && fold(r.value) === fold(tag));
  const shownTags = allTags || tags.length <= TAGS + 1 ? tags : tags.filter((t, i) => i < TAGS || tagOn(t));
  const company = wordOf(rules, "company"), place = wordOf(rules, "place"), key = companyKey(company);
  const works = useMemo(() => {
    const some = [...companies.values()].map((c) => ({ value: c.key, label: c.name })).sort((a, b) => compareNames(a.label, b.label));
    const was = wordOf(start.rules, "company"), wasKey = companyKey(was);
    return [{ value: "", label: "Any company" }, ...(wasKey && !companies.has(wasKey) ? [{ value: wasKey, label: was }] : []), ...some];
  }, [companies, start]);
  const hasPlaces = !!place || people.some((c) => c.addresses.length > 0) || start.rules.some((r) => r.kind === "place");

  const inIt = useMemo(() => inGroup(people, form, today), [people, form, today]);
  const names = useMemo(() => inIt.map(shownName), [inIt]);
  const sight = namesInSight(names, NAMES);

  const save = async () => {
    if (busy) return;
    const name = form.name.trim() || nameFor(rules);
    if (!rules.length) { setError({ text: "Choose who is in the group first." }); return; }
    if (groups.some((g) => g.id !== form.id && sameGroupName(g.name, name))) {
      setError({ text: `There is a group called “${name}” already. Give this one another name.`, name: true });
      page.current?.querySelector<HTMLElement>("[data-name] input")?.focus();
      return;
    }
    setBusy(true); setError(null);
    const mine = left.current.form;
    left.current.form = null;
    try { await onSave({ ...form, name }); } catch (e) { left.current.form = mine; setError({ text: explain(e) }); setBusy(false); }
  };

  return (
    <div class="pp-page" ref={page}>
      <div class="pp-edit">
        <header class="pp-page-head">{back}<h1>{start.id ? "Edit group" : "New group"}</h1></header>
        <div class="pp-fields pp-group-form">
          <p class="pp-quiet">Choose what the people in it have in common. The group keeps itself up to date.</p>
          {tags.length > 0 && (
            <div class="pp-group-set"><span class="lbl" id="pp-group-tags">Tag</span>
              <ChipGroup labelledBy="pp-group-tags">
                {shownTags.map((t) => <Chip key={t} pressed={tagOn(t)} onClick={() => setRules(tagOn(t) ? rules.filter((r) => r.kind !== "tag" || fold(r.value) !== fold(t)) : [...rules, { kind: "tag", value: t }])}><bdi>{t}</bdi></Chip>)}
                {tags.length > TAGS + 1 && <Chip expanded={allTags} onClick={() => setAllTags(!allTags)}>{allTags ? "Fewer" : "More"}</Chip>}
              </ChipGroup>
            </div>
          )}
          {works.length > 1 && <Select label="Company" value={key} options={works} onChange={(k) => word("company", works.find((o) => k && o.value === k)?.label ?? "")} />}
          {hasPlaces && <Field label="City or place" value={place} onInput={(value) => word("place", value.slice(0, LIMITS.short))} onEnter={() => void save()} hint="Looks in their addresses, at home and at work." />}
          <div class="pp-group-set"><span class="lbl" id="pp-group-plain">Also</span>
            <ChipGroup labelledBy="pp-group-plain">
              {PLAIN.map((kind) => { const on = rules.some((r) => r.kind === kind); return <Chip key={kind} pressed={on} onClick={() => setRules(on ? rules.filter((r) => r.kind !== kind) : [...rules, { kind }])}>{PLAIN_WORDS[kind]}</Chip>; })}
            </ChipGroup>
          </div>
          {rules.length > 1 && <Segmented kind="choice" label="Who is in the group" value={any ? "any" : "all"} items={[{ value: "all", label: "Fits all of these" }, { value: "any", label: "Fits any of these" }]}
            onChange={(v) => { const { any: _was, ...rest } = form; put(v === "any" ? { ...rest, any: true } : rest); }} />}
          {/* Left empty, the group is called after what was chosen, and the box says so. */}
          <div data-name=""><Field label="Name of the group" value={form.name} placeholder={nameFor(rules)} invalid={!!error?.name} describedBy={error?.name ? WRONG_ID : undefined} onEnter={() => void save()} onInput={(name) => put({ ...form, name: name.slice(0, LIMITS.groupName) })} /></div>
          <section class="pp-group-who" aria-label="In the group now">
            {inIt.length > 0 && (
              <>
                <div class="pp-faces" aria-hidden="true">
                  {inIt.slice(0, FACES).map((c, i) => <span key={c.id}><Face name={names[i] ?? ""} size={40} photo={c.photo} /></span>)}
                  {inIt.length > FACES && <span class="pp-faces-more num">+{inIt.length - FACES}</span>}
                </div>
                <p class="pp-quiet">{sight.names.map((name, i) => <span key={inIt[i]?.id}>{i > 0 && (i === sight.names.length - 1 && !sight.more ? " and " : ", ")}<bdi>{name}</bdi></span>)}{sight.more > 0 && <span class="num">{`, and ${sight.more} more`}</span>}</p>
              </>
            )}
            {rules.length > 0 && !inIt.length && <p class="pp-quiet">You can still save it. People join as soon as their card fits.</p>}
          </section>
        </div>
        <div class="pp-edit-foot">
          {error && <ErrorNote id={WRONG_ID} error={error.text} />}
          <div class="pp-add-acts">
            <Button kind="primary" onClick={() => void save()} busy={busy}>Save group</Button>
            <Button kind="ghost" onClick={() => { left.current.form = null; onClose(); }}>Cancel</Button>
            <span class="pp-quiet num" role="status">{rules.length ? `${inIt.length ? peopleSaid(inIt.length) : "No one"} in it now` : ""}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface GroupLineProps {
  group: SavedGroup;
  /** Everyone in it now, whatever is searched for. */
  people: Contact[];
  onCopy: (kind: CopyKind) => void;
  onSaveFile: () => void;
  onSelect: () => void;
  onEdit: () => void;
  onDelete: () => void;
}
/** Over the list while a group is shown: how many, by which rules, and what can be done with all of them. */
export function GroupLine({ group, people, onCopy, onSaveFile, onSelect, onEdit, onDelete }: GroupLineProps) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const has = useMemo(() => ({ email: oneEach(people, "email").values.length > 0, phone: oneEach(people, "phone").values.length > 0 }), [people]);
  const pick = (run: () => void) => () => { setMenu(null); run(); };
  return (
    <div class="pp-filter pp-group-line">
      <p class="pp-quiet"><b class="num">{peopleSaid(people.length)}</b> <span><bdi>{rulesSaid(group)}</bdi></span></p>
      <IconButton icon="more" label={`More for the group ${group.name}`} haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 230, y: r.bottom + 4 }); }} />
      {menu && (
        <Popover x={menu.x} y={menu.y} width={230} label={`More for the group ${group.name}`} onClose={() => setMenu(null)}>
          {has.email && <MenuItem icon="copy" onClick={pick(() => onCopy("email"))}>Copy email addresses</MenuItem>}
          {has.phone && <MenuItem icon="copy" onClick={pick(() => onCopy("phone"))}>Copy phone numbers</MenuItem>}
          {people.length > 0 && <><MenuItem icon="download" onClick={pick(onSaveFile)}>Save as a contacts file…</MenuItem><MenuItem icon="check" onClick={pick(onSelect)}>Select everyone in it</MenuItem><MenuSep /></>}
          <MenuItem icon="edit" onClick={pick(onEdit)}>Edit group…</MenuItem>
          <MenuItem icon="trash" danger onClick={pick(onDelete)}>Delete group</MenuItem>
        </Popover>
      )}
    </div>
  );
}

export function GroupEmpty({ group, onEdit, onEnd }: { group: SavedGroup; onEdit: () => void; onEnd: () => void }) {
  return <EmptyPanel size="compact" icon="users" announce title={<>No one is in “<bdi>{group.name}</bdi>” now</>} body="People join as soon as their card fits." action={{ label: "Show everyone", onClick: onEnd }} secondary={{ label: "Edit group", onClick: onEdit }} />;
}
