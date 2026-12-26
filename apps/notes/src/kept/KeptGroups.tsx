// Other apps' sections in the "Kept about this" panel, under Notes' own: a small heading per app (its name and icon
// from Mini's app list, for the app Notes ASKED, never from the answer), then that app's sections. A row opens in the
// app that keeps it, in its own view. Text is drawn as text; nothing in an answer is markup.
import { AppIcon, Icon, ago } from "@mini/kit";
import { ICONS } from "@mini/kit";
import type { KeptItem, KeptSource } from "@mini/sdk/kept";
import { countWords } from "../shelf/model";
import { sectionPrivate, type KeptGroup } from "./about";

/** The app's icon, served by Mini for the app id Notes asked. */
export const appIconUrl = (hostUrl: string, appId: string): string => `${hostUrl.replace(/\/+$/, "")}/api/v1/apps/${encodeURIComponent(appId)}/icon`;

/** A kit icon by name, when the name is one; otherwise none. */
const kitIcon = (name: string | undefined): string | null => (name && Object.hasOwn(ICONS, name) ? name : null);

export const PRIVATE_WORDS = "Only you can see this";

/** Ids for the headings: an app id and a section id are safe characters already; keep them so. */
const idPart = (s: string) => s.replace(/[^a-zA-Z0-9-]/g, "-");

function KeptRow({ item, source, lockRow, onOpen }: { item: KeptItem; source: KeptSource | undefined; lockRow: boolean; onOpen: (item: KeptItem) => void }) {
  const meta = [item.badge, item.scope].filter(Boolean).join(" · ");
  const icon = kitIcon(source?.icon);
  return (
    <button type="button" class="item kept-item" onClick={() => onOpen(item)}>
      <div class="top">
        {icon && <span class="kind" role="img" aria-label={source?.label} title={source?.label}><Icon name={icon} size={11} /></span>}
        <span class="title" dir="auto" title={item.title}>{item.title}</span>
        {lockRow && <span class="lock" role="img" aria-label={PRIVATE_WORDS} title={PRIVATE_WORDS}><Icon name="lock" size={11} /></span>}
        {item.pinned && <span class="pin" role="img" aria-label="Pinned"><Icon name="pin" size={11} /></span>}
        {item.updatedAt !== undefined && <span class="when">{ago(item.updatedAt)}</span>}
      </div>
      {(item.snippet || meta) && <div class="sub">{item.snippet ?? meta}</div>}
      {item.snippet && meta && <div class="sub meta">{meta}</div>}
    </button>
  );
}

/** `part`: set on a second list in the same panel, so an app in both has a heading of its own in each. */
export function KeptGroups({ groups, hostUrl, onOpen, part }: { groups: readonly KeptGroup[]; hostUrl: string; part?: string; onOpen: (group: KeptGroup, item: KeptItem) => void }) {
  return (
    <>
      {groups.map((g) => {
        const head = `kept-${part ? `${part}-` : ""}${idPart(g.provider.appId)}`;
        return (
          <section key={g.provider.appId} class="about-app" aria-labelledby={head} data-app={g.provider.appId}>
            <h3 id={head} class="about-app-head">
              {hostUrl && <AppIcon src={appIconUrl(hostUrl, g.provider.appId)} size={14} fallback="box" />}
              <span class="name">{g.provider.appName}</span>
            </h3>
            {g.sections.map((sec) => {
              const locked = sectionPrivate(sec, g.sources);
              const sid = `${head}-${idPart(sec.id)}`;
              return (
                <section key={sec.id} class="about-sec" aria-labelledby={sid}>
                  <h4 id={sid} class="cap">
                    {/* After the name, as in the sources rail: before it, this heading alone would start further in than the rest. */}
                    {sec.label} {locked && <span class="lock" role="img" aria-label={PRIVATE_WORDS} title={PRIVATE_WORDS}><Icon name="lock" size={11} /></span>} <span class="num">{countWords(sec.total)}</span>
                  </h4>
                  {sec.items.map((item) => (
                    <KeptRow key={`${item.source}\n${item.id}`} item={item} source={g.sources.get(item.source)} lockRow={!locked && g.sources.get(item.source)?.private === true} onOpen={(i) => onOpen(g, i)} />
                  ))}
                  {sec.total > sec.items.length && <p class="about-more">{`and ${countWords(sec.total - sec.items.length)} more`}</p>}
                </section>
              );
            })}
          </section>
        );
      })}
    </>
  );
}
