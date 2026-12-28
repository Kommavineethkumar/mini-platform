// The quick actions of apps in other languages (core/app/quickTongue.ts): what a table gets when its words are not English.
import { describe, expect, it } from "vitest";
import { WORD_LANGUAGES } from "../src/core/app/words";
import { quickActs, type QuickIo, quickPlans } from "../src/core/app/quickActs";
import { QUICK_TEXTS, quickTexts, TONGUES, tongueOf } from "../src/core/app/quickTongue";
import { tablesOf } from "../src/core/app/records";

type Fields = Record<string, string>;
const NOW = new Date(2026, 11, 28, 9, 5);
const plan = (code: string, fields: Fields, labels: Fields = {}) => quickPlans(tablesOf(`<script type="application/json" data-mini-tables>${JSON.stringify({ things: { one: "x", title: "title", fields: { title: "text!", ...fields }, labels } })}</script>`), tongueOf(code)).things;
const words = (code: string, fields: Fields, r: Record<string, unknown>, io: Partial<QuickIo> = {}) => quickActs(plan(code, fields), r, { now: NOW, me: "Priya Nair", ...io }).map((a) => a.words);

/** To do, being done, done; somebody has it; a day it is due. */
const DAILY: Record<string, [string, string, string]> = {
  de: ["Offen", "In Arbeit", "Erledigt"], fr: ["À faire", "En cours", "Terminé"], es: ["Pendiente", "En curso", "Hecho"], pt: ["A fazer", "Em andamento", "Concluído"],
  it: ["Da fare", "In corso", "Completato"], nl: ["Te doen", "Bezig", "Klaar"], sv: ["Att göra", "Pågår", "Klar"], pl: ["Do zrobienia", "W toku", "Zrobione"],
  tr: ["Yapılacak", "Devam ediyor", "Tamamlandı"], ru: ["К выполнению", "В работе", "Готово"], id: ["Belum dimulai", "Sedang dikerjakan", "Selesai"], vi: ["Cần làm", "Đang làm", "Hoàn thành"],
  hi: ["करना है", "जारी है", "पूरा हुआ"], ta: ["செய்ய வேண்டியது", "நடைபெறுகிறது", "முடிந்தது"], te: ["చేయాలి", "జరుగుతోంది", "పూర్తయింది"], ar: ["للتنفيذ", "قيد التنفيذ", "مكتمل"],
  ja: ["未着手", "進行中", "完了"], ko: ["할 일", "진행 중", "완료"], zh: ["待办", "进行中", "已完成"],
};

describe("the words of other languages", () => {
  it("are there for every language Mini's own words are in, each group and each text of a button", () => {
    expect([...TONGUES].sort()).toEqual([...WORD_LANGUAGES].sort());
    for (const code of TONGUES) {
      const texts = quickTexts(code) ?? {}, tongue = tongueOf(code);
      for (const en of [...QUICK_TEXTS, "Undo", "That could not be saved. Try again."]) {
        expect(texts[en], `${code}: ${en}`).toBeTruthy();
        expect(texts[en], `${code}: ${en}`).not.toBe(en);
        expect(texts[en]?.includes("{0}"), `${code}: ${en}`).toBe(en.includes("{0}"));
        expect(texts[en]?.includes("{1}"), `${code}: ${en}`).toBe(en.includes("{1}"));
      }
      for (const en of ["done", "approved", "rejected", "waiting", "status", "assigned to", "due"]) expect(tongue?.means(tongue.says(en) ?? ""), `${code}: ${en}`).toBe(en);
    }
    expect(tongueOf("")).toBeNull();
    expect(quickTexts("cy")).toBeNull();
  });

  it.each(Object.entries(DAILY))("take the next step, end, take and put off in %s", (code, [open, doing, done]) => {
    const f = { owner: "text", status: `choice: ${open} | ${doing} | ${done}`, due: "date" };
    expect(words(code, f, { status: open, due: "2026-12-20" }, { most: 4 })).toEqual(["Take it", doing, done, "Tomorrow"]);
    expect(words(code, f, { status: doing, owner: "Priya Nair" })).toEqual([done]);
    expect(words(code, f, { status: done, due: "2026-12-20" })).toEqual([]);
  });
});

describe("a table in another language", () => {
  it("is understood by the names of its fields as the page has them", () => {
    const f = { zustaendig: "text", stand: "choice: Offen | Erledigt", faellig: "date" };
    expect(words("de", f, { stand: "Offen", faellig: "2026-12-01" })).toEqual(["Take it", "Erledigt", "Tomorrow"]);
    expect(plan("de", { a: "text", b: "choice: Offen | Erledigt", c: "date" }, { a: "Zuständig", b: "Status", c: "Fällig" })).toMatchObject({ field: "b", who: "a", due: "c" });
    expect(plan("ja", { tantou: "text", s: "choice: 未着手 | 完了", k: "date" }, { tantou: "担当者", s: "状態", k: "期限" })).toMatchObject({ field: "s", who: "tantou", due: "k" });
  });

  it("knows a word by any of its endings, and one that starts it off", () => {
    const means = (code: string, w: string) => tongueOf(code)?.means(w);
    for (const w of ["klar", "klart", "Klara"]) expect(means("sv", w)).toBe("done");
    for (const w of ["Отменён", "отменено", "ОТМЕНЕНЫ"]) expect(means("ru", w)).toBe("cancelled");
    for (const w of ["terminé", "Terminées", "termine"]) expect(means("fr", w)).toBe("done");
    expect(means("de", "faellig")).toBe("due");
    expect(means("de", "bezahltAm")).toBe("paid on");
    expect(means("de", "Wartet auf Teile")).toBe("waiting");
    expect(means("de", "Offen")).toBeUndefined();
  });

  it("goes round what nobody works towards", () => {
    expect(words("de", { status: "choice: Geplant | Läuft | Wartet auf Teile | Abgesagt | Erledigt" }, { status: "Läuft" })).toEqual(["Erledigt"]);
    expect(words("fr", { statut: "choice: Nouveau | En discussion | Gagné | Perdu" }, { statut: "En discussion" })).toEqual(["Gagné"]);
    expect(plan("de", { stand: "choice: Gut | Gefährdet | Schlecht" })).toBeUndefined();
    expect(plan("es", { tipo: "choice: Blog | Vídeo", tamaño: "number" })).toBeUndefined();
  });

  it("shows a yes with its no, never to who asked", () => {
    const f = { solicitadoPor: "text", aprobador: "text", estado: "choice: Pendiente | Aprobado | Rechazado" }, r = { estado: "Pendiente", solicitadoPor: "Ben Ode", aprobador: "Priya Nair" };
    expect(words("es", f, r)).toEqual(["Aprobado", "Rechazado"]);
    expect(words("es", f, r, { me: "Ben Ode" })).toEqual([]);
    expect(words("zh", { status: "choice: 待审批 | 已批准 | 已拒绝" }, { status: "待审批" })).toEqual(["已批准", "已拒绝"]);
  });

  it("ends what has only a tick or a day for it, in a word of that language", () => {
    expect(words("fr", { fait: "yesno" }, { fait: false })).toEqual(["Fait"]);
    expect(words("de", { bezahltAm: "date" }, {})).toEqual(["Bezahlt"]);
    expect(words("ta", { done: "yesno" }, { done: false })).toEqual([tongueOf("ta")?.says("done")]);
  });

  it("leaves alone the day a contract ends, and English apps as they were", () => {
    expect(plan("de", { status: "choice: Offen | Erledigt", ablaufdatum: "date" })?.due).toBeUndefined();
    const t = tablesOf(`<script type="application/json" data-mini-tables>${JSON.stringify({ t: { one: "t", title: "title", fields: { title: "text!", fait: "yesno", stand: "choice: Offen | Erledigt" } } })}</script>`);
    expect(quickPlans(t, tongueOf(""))).toEqual(quickPlans(t));
  });
});
