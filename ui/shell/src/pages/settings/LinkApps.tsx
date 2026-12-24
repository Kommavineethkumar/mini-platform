// Flow BRW-24, Settings side: the app each kind of link from another app opens in, when the person chose one with "Always use this"
// in the link chooser (frame/IntentChooser.tsx). Clearing one saved choice leaves other choices, including a legacy fallback, in place.
import { Button } from "@mini/kit";
import { DEFAULTS_KEY, linkChoices, withDefault } from "../../state/intents";
import { appById } from "../../state/store";
import { Setting } from "./SettingsUi";

export function LinkApps({ get, save, busy }: { get<T>(key: string, fallback: T): T; save(key: string, value: unknown): Promise<unknown>; busy?: boolean }) {
  const defaults = get<unknown>(DEFAULTS_KEY, {});
  const choices = linkChoices(defaults);
  const fallback = choices.some((c) => c.kind === null);
  const name = (appId: string) => appById.value.get(appId)?.manifest.name ?? appId;
  return (
    <Setting id="link-apps" title="Links from other apps"
      sub={choices.length
        ? <>
          {choices.map((c) => <span key={c.key} style={{ display: "block", overflowWrap: "anywhere" }}>
            {c.kind ? `Saved choice for ${c.noun}: ${name(c.appId)}.` : `Fallback choice for links: ${name(c.appId)}.`}
          </span>)}
          {fallback && <span style={{ display: "block" }}>Mini may still use the fallback after you clear a web, mail, or file choice.</span>}
        </>
        : "When more than one app can open a link, Mini asks which. \"Always use this\" there remembers the app for that kind of link."}
      help="A link that only one app can open goes there at once. Web, mail and file links are remembered separately. Mini always asks before an app you made or added opens a website."
      control={choices.length ? <span style={{ display: "inline-flex", gap: "var(--sp-2)", flexWrap: "wrap", justifyContent: "flex-end" }}>
        {choices.map((c) => (
          <Button key={c.key} kind="ghost" disabled={busy} label={c.kind ? `Clear choice for ${c.noun}` : "Clear fallback choice for links"}
            onClick={() => void save(DEFAULTS_KEY, withDefault(get<unknown>(DEFAULTS_KEY, {}), c.key, null))}>
            {c.kind ? choices.length === 1 ? "Clear choice" : `Clear ${c.kind} choice` : "Clear fallback"}
          </Button>
        ))}
      </span> : undefined} />
  );
}
