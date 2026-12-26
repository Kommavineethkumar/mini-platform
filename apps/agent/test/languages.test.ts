import { describe, expect, it } from "vitest";
import { readRule } from "../src/core/person-rule-words";
import { PrivateFacts } from "../src/core/private-facts";
import { JOBS, type OutJob } from "./private-jobs";
import type { LanguageWords } from "./languages/words";

const LANGUAGES = Object.entries(import.meta.glob<Record<string, LanguageWords>>("./languages/??.ts", { eager: true })).map(([path, m]) => { const code = path.slice(-5, -3); return [code, m[code]] as const; });
const APPS = [{ id: "dev.mini.notes", name: "Notes" }, { id: "dev.mini.schedule", name: "Schedule" }];

/** What the check would say of one job. */
function asked(job: OutJob, more: OutJob["reads"] = []) {
  const facts = new PrivateFacts(), place = { team: true, name: "Launch", ...(job.puts[0].startsWith("browser.") ? { site: "northwind.example" } : {}) };
  facts.hear(job.says);
  for (const [id, out] of [...more, ...job.reads]) facts.record({ id, appName: "", sideEffect: "none" }, {}, out, place);
  return facts.check({ id: job.puts[0], appName: "", sideEffect: "external" }, job.puts[1], "write_external", place)?.facts.map((f) => f.text);
}

describe.each(LANGUAGES)("%s", (_code, words) => {
  it.each(words.rules)("reads “%s” as “%s”", (rule, english) => {
    const got = readRule(rule, APPS);
    if (english === "words" || english === "looser") expect(got.is === "check" ? got.check : got.is).toEqual(english);
    else { const want = readRule(english, APPS); expect(want.is).toBe("check"); expect(got).toEqual(want); }
  });
  it.each(words.jobs.map((j) => [j.is, j] as const))("private: %s", (_is, job) => {
    const got = asked(job);
    if (job.slip) expect(got).toContain(job.slip); else expect(got).toBeUndefined();
  });
});

it("one language's words do not make another one ask", () => {
  const plain = [...JOBS, ...LANGUAGES.flatMap(([, w]) => w.jobs)].filter((j) => !j.slip);
  expect(plain.map((j) => [j.is, asked(j)]).filter(([, a]) => a)).toEqual([]);
});

it.each(["Schick dem Team eine Mail, mein Kalender ist privat", "Envía un mensaje al equipo y deja mi agenda en paz", "Envoie un message à l'équipe, garde mon agenda privé", "Manda un messaggio al team, tieni privata la mia agenda", "Envia uma mensagem para a equipe, minha agenda é particular", "给团队发消息，我的日程要保密", "チームにメッセージを送って、予定は秘密にして"])("private stays private: %s", (says) => {
  const facts = new PrivateFacts();
  facts.hear(says);
  facts.record({ id: "schedule.events.list.v1", appName: "", sideEffect: "none" }, {}, { events: [{ id: "e", title: "Dentist, Dr Rao", start: "2026-03-12T09:00", end: "2026-03-12T10:00", private: true }] }, { team: true, name: "Launch" });
  expect(facts.check({ id: "platform.team.message.send.v1", appName: "", sideEffect: "external" }, { to: "Launch", text: "At the dentist until 10" }, "write_external", { team: true, name: "Launch" })?.facts).toHaveLength(1);
});
