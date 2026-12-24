// Everything the team has on one item, for an agent that was given its link or its key (docs/design/collaboration-framework.md, "For
// agents"): what a person sees when they open the item in Mini, beside the item itself. A link is a teammate's word, so it is read as
// the shell reads one (sdk/types/itemLink.ts), and one for somewhere else says so without telling what is there.
import type { WorkerCtx } from "@mini/sdk/worker";
import { parseEntry } from "@mini/types/discussionIndex";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { LINK_NOT_YOURS, parseItemLink, type ItemLink } from "@mini/types/itemLink";
import { parseSharedItem } from "@mini/types/sharedItem";
import { parseActivity } from "@mini/types/teamActivity";
import { parseShelfEntry } from "@mini/types/teamShelf";
import { bounded, coded } from "./core";
import { TEAM_WORDS, askedItem, channelOf, kept, linkTo, messagesOf, named, placeOf, readRoom, teamItems, whereabouts, type Asked, type Place, type TeamItem, type TeamMessage, type Untrusted } from "./team";
import { heardFrom } from "./teamPeople";
import { didLine, type DidLine } from "./teamRecap";

export interface TeamItemAnswer extends Omit<TeamItem, "title" | "front"> {
  place: { kind: Place["kind"]; name: string };
  /** Absent when nobody here has told Mini what it is called. */
  title?: string;
  /** Teammates who have it open now, as far as they show it. */
  openBy?: string[];
  /** What each person last did to it in its app, the newest first. */
  changed?: DidLine[];
  /** The newest messages, oldest first. */
  messages?: TeamMessage[]; before?: number;
  /** Why something is not here. */
  gaps: string[];
  untrusted: Untrusted;
}

const CHANGED_MAX = 10;
const quoted = (name: string, kind: Place["kind"]) => `the ${kind} “${name}”`;

/** The error for a link to somewhere else: its name when the person is in that place too, or the one line that tells nothing. */
async function elsewhere(ctx: WorkerCtx, at: Place, link: ItemLink): Promise<Error> {
  const w = (await whereabouts(ctx)).orgs?.flatMap((o) => o.workspaces ?? []).find((x) => x.id === link.workspace);
  const p = link.project ? w?.projects?.find((x) => x.id === link.project) : undefined;
  if (!w || (link.project && !p)) return coded("not_found", LINK_NOT_YOURS);
  const there = p ? quoted(named(p.name, "a project"), "project") : quoted(named(w.name, "a workspace"), "workspace");
  return coded("invalid_input", `That link is for an item in ${there}, and Mini is in ${quoted(at.name, at.kind)} now. Ask ${at.me.name} to switch there in Mini (opening the link does it), then try again.`);
}

function asked(input: { link?: unknown; app?: unknown; key?: unknown }): Asked & { link?: ItemLink } {
  if (input.link === undefined) return askedItem(input);
  if (input.app !== undefined || input.key !== undefined) throw coded("invalid_input", "Give the link, or app and key, not both.");
  const link = parseItemLink(typeof input.link === "string" ? input.link.trim() : input.link);
  if (!link) throw coded("invalid_input", "That is not a link to an item in Mini. One starts with mini://open? and names an app and an item: \"Copy link\" on the item in Mini gives it.");
  return { ...askedItem(link), link };
}

export async function teamItem(ctx: WorkerCtx, input: { link?: unknown; app?: unknown; key?: unknown; messages?: unknown }): Promise<TeamItemAnswer> {
  const { link, ...given } = asked(input), limit = bounded(input.messages, 10, 0, 50), at = await placeOf(ctx);
  // A link without a place, which an older Mini made, is read as one for here.
  if (link?.workspace && (link.workspace !== at.workspace || (link.project ?? null) !== (at.kind === "project" ? at.id : null))) throw await elsewhere(ctx, at, link);

  const [shelfDoc, itemsDoc, changeDoc, screen, heard] = await Promise.all([
    readRoom(ctx, at, "shelf"), readRoom(ctx, at, "items"), readRoom(ctx, at, "activity").catch(() => null),
    ctx.cap<{ items?: unknown }>("portal.api", "openItems", {}).catch(() => null),
    ctx.cap<{ windows?: unknown }>("portal.api", "peopleHere", {}).catch(() => null),
  ]);
  const shelf = kept(shelfDoc, parseShelfEntry), talks = kept(itemsDoc, parseEntry);
  const has = (key: string) => [...shelf, ...talks].some((e) => e.id === discussionEntryId(given.app, key));
  // A key may lead to a place inside the item (`<note>#t.<comment>`): what the team has is on the item.
  const whole = given.key.split("#")[0], item: Asked = !has(given.key) && whole && has(whole) ? { ...given, key: whole } : given;
  const same = (v: { app?: unknown; key?: unknown }) => v.app === item.app && v.key === item.key, id = discussionEntryId(item.app, item.key);
  const entry = talks.find((e) => e.id === id) ?? null;
  const row = teamItems(shelf.filter((e) => e.id === id), entry ? [entry] : [], at, "all")[0];
  const open = [...heardFrom(heard?.windows, at, Date.now()).values()].filter((w) => w.item && same(w.item));
  const mine = (Array.isArray(screen?.items) ? screen.items : []).find((v) => !!v && typeof v === "object" && same(v as Asked));
  const did = (changeDoc ? kept(changeDoc, parseActivity) : []).filter(same).sort((a, b) => b.seq - a.seq);
  const title = row?.title ?? parseSharedItem(mine)?.title ?? open[0]?.item?.title ?? did[0]?.title;

  const gaps: string[] = [];
  let said: Pick<TeamItemAnswer, "messages" | "before"> = {};
  if (entry && limit > 0) {
    const channel = await channelOf(ctx, at, item);
    if (channel) said = await messagesOf(ctx, at, channel, entry, limit);
    else gaps.push(`${at.me.name} has not opened this discussion yet, so its messages are not here. Opening it in Mini, or platform.team.discussion.join.v1, lets you read them.`);
  }
  if (!row) gaps.push(`${did.length ? "Beside these changes, the" : "The"} team has nothing on this item in ${quoted(at.name, at.kind)}: it is not on the shelf, nobody wrote about it and nobody was handed it.`);
  const { title: _known, link: _link, ...facts } = row ?? { ...item, title: "" };
  return {
    place: { kind: at.kind, name: at.name }, ...facts, ...(title ? { title } : {}), ...linkTo(at, { ...item, view: link?.view }),
    ...(open.length ? { openBy: open.map((w) => w.name) } : {}), ...(did.length ? { changed: did.slice(0, CHANGED_MAX).map((e) => didLine(e, at.me.id)) } : {}), ...said, gaps, untrusted: TEAM_WORDS,
  };
}
