export type SidebarEntryKind = "tab" | "task" | "session" | "chat" | "run" | "item";

export interface SidebarEntry {
  /** Unique within the app. */
  id: string;
  kind: SidebarEntryKind;
  title: string;
  subtitle?: string;
  /** Engine label shown beside the row status. */
  badge?: string;
  /** Mounted view instance that owns this entry. */
  ownerInstance?: string;
  /** `data:` URL (SVG/PNG, ≤ 8 KB) or a path inside the app's package. */
  icon?: string;
  /** Tabs: the page URL (shown as the domain). */
  url?: string;
  /** Arc folder / Stacks pile. */
  group?: { id: string; title: string; color?: string };
  /** Opener (lineage); agent tabs nest under their chat. */
  parentId?: string;
  pinned?: boolean;
  /** Milliseconds. Day places entries on its time spine. */
  openedAt?: number;
  lastActiveAt?: number;
  /** Hidden until then; Day's "Later" section. */
  snoozedUntil?: number;
  state?: { active?: boolean; loading?: boolean; audible?: boolean; agent?: boolean; unread?: boolean; badge?: number | string };
  /** `data:` URL ≤ 64 KB (Stacks piles). */
  thumbnail?: string;
  /** A live mini-chart on the row: 2 to 60 numbers (not negative); the top of the box is `max` (default the largest). */
  spark?: { values: number[]; max?: number; tint?: "accent" | "ok" | "warn" | "danger"; label?: string };
  order?: number;
  /** `true`: this row holds private data and is shown as a neutral placeholder while Mini is locked or Presenting. `false`: it may show. Absent: follows the app's `shell.sidebar` `privacy` declaration (`private` or nothing = public). */
  private?: boolean;
  /** Context menu items; picking one sends `sidebar.action {id, action}`. */
  actions?: { id: string; label: string; destructive?: boolean }[];
}
