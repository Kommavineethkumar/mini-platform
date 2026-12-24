// The shell's install-review words are the shared table (sdk/types/capabilities.ts), the same one Builder's preview reads. The
// shell adds only what the table cannot know: what other apps call their actions, and the line for top bar alerts.
import { afterEach, describe, expect, it } from "vitest";
import * as shared from "@mini/types";
import { namesFromApps, noteActionNames, noteCatalog, resetActionNamesForTest } from "../../state/actionNames";
import { capabilityInfo, constraintsOf } from "../common/capabilities";

afterEach(() => { resetActionNamesForTest(); namesFromApps(() => []); });

describe("the shell's capability words", () => {
  it("are the shared table's, not a copy", () => {
    for (const id of shared.CAPABILITY_IDS) expect(capabilityInfo(id, { roots: ["~"], hosts: ["a.com"] } as never), id).toEqual(shared.capabilityInfo(id, { roots: ["~"], hosts: ["a.com"] } as never));
    expect(constraintsOf).toBe(shared.constraintsOf);
  });
  it("answer every id the platform knows with its own words, and an unknown id as sensitive", () => {
    for (const id of shared.CAPABILITY_IDS) expect(capabilityInfo(id).sentence, id).not.toContain("Not recognised");
    expect(capabilityInfo("host.service").sensitive).toBe(true);
    expect(capabilityInfo("from.the.future")).toMatchObject({ sensitive: true });
    expect(capabilityInfo("topbar.alerts")).toMatchObject({ title: "Top bar alerts", sensitive: false });
  });
  it("name the actions an app may use in other apps: the host's word first, then the installed apps, then the catalogue", () => {
    const say = () => capabilityInfo("actions.invoke", { actions: ["spending.add.v1", "notes.list.v1", "trips.next.v1"] } as never).sentence;
    expect(say()).toBe("Use only these actions of other apps: Spending (add), Notes (list) and Trips (next)");
    const app = (name: string, id: string, title: string) => ({ name, manifest: { name, actions: [{ id, title }] } });
    noteCatalog([app("Trips", "trips.next.v1", "See the next trip"), app("Made up", "notes.list.v1", "Nothing at all")]);
    namesFromApps(() => [app("Notes", "notes.list.v1", "List notes"), app("Made up", "spending.add.v1", "Nothing at all")]);
    noteActionNames({ "spending.add.v1": { app: "Spending", title: "Add spending" }, bad: { app: 3 }, worse: null });
    expect(say()).toBe("Use only these actions of other apps: Spending (add spending), Notes (list notes) and Trips (see the next trip)");
    // The same where a review keeps the limits under `constraints`.
    expect(capabilityInfo("actions.invoke", { constraints: { actions: ["spending.add.v1"] } } as never).sentence).toBe("Use only these actions of other apps: Spending (add spending)");
  });
});
