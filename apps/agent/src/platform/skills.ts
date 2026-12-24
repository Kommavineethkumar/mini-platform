// Skills as both platforms hand them to the Agent: the host's list with what the person decided on it (core/skillChoices.ts),
// and one skill's text only when it is in use. The Skills sheet reads any of them (`peekSkill`), to show it.
import { asSkillBody, asSkills, skillContext } from "../core/skills";
import { loadChoices, notInUse, skillState, withChoices, type ChoiceStores } from "../core/skillChoices";
import type { AgentPlatform } from "../core/types";

type Ask = (op: "skills" | "skillsForResume" | "skill", args: Record<string, unknown>) => Promise<unknown>;

export function skillPorts(ask: Ask, stores: () => ChoiceStores): Required<Pick<AgentPlatform, "listSkills" | "listSkillsForResume" | "readSkill" | "peekSkill">> {
  const decided = async (asked: Promise<unknown>) => { const [raw, choices] = await Promise.all([asked, loadChoices(stores())]); return withChoices(asSkills(raw), choices); };
  return {
    async listSkills(context) {
      try {
        return await decided(ask("skills", skillContext(context)));
      } catch {
        return []; // older host: no skills
      }
    },
    listSkillsForResume: async (context) => decided(ask("skillsForResume", skillContext(context))),
    async readSkill(id, context) {
      const body = asSkillBody(await ask("skill", { id, ...skillContext(context) }));
      if (!body) return undefined;
      // Decided on the text that was just read, not on the list: it may have changed in between.
      const state = skillState(body, await loadChoices(stores()));
      if (state !== "on") throw Object.assign(new Error(notInUse({ name: body.name, state })), { code: "skill_not_in_use", state });
      return { ...body, state };
    },
    async peekSkill(id, context) {
      const body = asSkillBody(await ask("skill", { id, ...skillContext(context) }));
      return body && { ...body, state: skillState(body, await loadChoices(stores())) };
    },
  };
}
