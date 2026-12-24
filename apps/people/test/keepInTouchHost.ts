// The real Keep in touch, kept in memory, as another app's view meets it: what People sends and reads is checked against its own code.
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../../keepintouch/manifest.json";
import worker from "../../keepintouch/src/worker";

const declared: string[] = manifest.actions.map((a) => a.id);

export function keepInTouch() {
  const host = createTestHost({ manifest: manifest as never }), asked: [string, unknown][] = [], failing = new Map<string, unknown>();
  const run = async (action: string, input: unknown): Promise<unknown> => {
    if (!declared.includes(action)) throw Object.assign(new Error(`No installed app provides ${action} here.`), { code: "not_found" });
    asked.push([action, input]);
    if (failing.has(action)) throw failing.get(action);
    return host.run(worker, action as "keepintouch.people.search.v1", input as object, { actor: { kind: "app", appId: "dev.mini.people" } } as never);
  };
  return {
    run, failing,
    /** What this app was asked, by the last words of the action: "people.search", "person.add". */
    asked: (what: string) => asked.filter(([a]) => a === `keepintouch.${what}.v1`).map(([, input]) => input),
    add: (name: string, more: object = {}) => run("keepintouch.person.add.v1", { name, ...more }) as Promise<{ person: { id: string } }>,
    everyone: async () => ((await run("keepintouch.people.search.v1", { limit: 200 })) as { people: { id: string; name: string; talkedToday: boolean }[] }).people,
    whole: async (id: string) => ((await run("keepintouch.person.get.v1", { id, contact: true })) as { person: Record<string, unknown> }).person,
  };
}
