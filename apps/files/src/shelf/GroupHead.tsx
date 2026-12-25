// The heading of a group in Shared files: its name and count fold it, and its menu renames it or takes it apart.
import { Icon } from "@mini/kit";
import { MoreMenu } from "../MoreMenu";
import type { Group } from "./groups";
import { plural } from "./shelf";

export function GroupHead({ group, open, fixed, fresh, change, onFold, onRename, onApart }: { group: Group; open: boolean; /** A filter shows what it finds, so nothing folds. */ fixed: boolean; /** So many in it are new to this person. */ fresh: number; /** Left out for who may only look. */ change?: { online: boolean }; onFold: () => void; onRename: () => void; onApart: () => void }) {
  const said = `${group.name}, ${plural(group.files.length, "file")}${!open && fresh ? `, ${fresh} new` : ""}`;
  return <div class="shelf-group-head">
    <button type="button" class="shelf-fold" aria-label={said} aria-expanded={open} aria-disabled={fixed || undefined} onClick={() => { if (!fixed) onFold(); }}>
      <Icon name={open ? "down" : "right"} size={12} /><strong title={group.name}>{group.name}</strong><span class="shelf-count">{group.files.length}</span>
      {!open && fresh > 0 && <span class="shelf-mark"><i aria-hidden="true" />{fresh} new</span>}
    </button>
    {change && <MoreMenu label={`More for the group ${group.name}`} menuLabel="Group" width={280} groups={[[
      { key: "rename", label: "Rename group…", icon: "edit", disabled: !change.online, onSelect: onRename },
      { key: "apart", label: "Take the group apart", sub: "The files stay shared", icon: "folder", disabled: !change.online, onSelect: onApart },
    ]]} />}
  </div>;
}
