// @vitest-environment happy-dom
// What is pressed is what opens, also while a search or "Only mine" hides it from its list.
import { describe, expect, it } from "vitest";
import access from "../src/core/ready/pages/access";
import clientwork from "../src/core/ready/pages/clientwork";
import courses from "../src/core/ready/pages/courses";
import frontdesk from "../src/core/ready/pages/frontdesk";
import garage from "../src/core/ready/pages/garage";
import homes from "../src/core/ready/pages/homes";
import hotel from "../src/core/ready/pages/hotel";
import launch from "../src/core/ready/pages/launch";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

describe("what is pressed is what opens", () => {
  it("Homes: a request of somebody else, from the page of its home, with Only mine on", { timeout: 60_000 }, async () => {
    await use(homes, async (by) => {
      const { homes: all, requests } = by.kept;
      const h = all?.add({ home: "4 Mill Lane", tenant: "Mia Berg" }) as { id: string };
      requests?.add({ home: h.id, what: "A lamp is out", who: "Tom Reed", state: "Open", told: day(-3) });
      requests?.add({ home: h.id, what: "The tap drips", who: "Leo Berg", state: "Open", told: day(-3) });
      await drawn();
      await by.press("Only mine");
      expect(by.text("#requests")).not.toContain("The tap drips");
      await by.open("homes", h.id);
      await by.press("The tap drips");
      expect(by.text("#request h2")).toBe("The tap drips");
    });
  });
  it("Car workshop: a job from Mini's search while another word stands in the search box", { timeout: 60_000 }, async () => {
    await use(garage, async (by) => {
      const { cars, jobs } = by.kept;
      const [a, b] = ["AB 123", "XY 987"].map((plate) => cars?.add({ plate })) as { id: string }[];
      jobs?.add({ car: a?.id, what: "New tyres", day: day(0), state: "Here", who: "Tom Reed" });
      const brakes = jobs?.add({ car: b?.id, what: "Brakes squeak", day: day(0), state: "Here", who: "Tom Reed" }) as { id: string };
      await drawn();
      by.type("#find-jobs", "AB 123");
      await drawn();
      await by.open("jobs", brakes.id);
      expect(by.text("#job h2")).toBe("Brakes squeak");
    });
  });
  it("Guest rooms: the room of a request, with Only mine on, and a request that was done weeks ago", { timeout: 60_000 }, async () => {
    await use(hotel, async (by) => {
      const { rooms, asks } = by.kept;
      rooms?.add({ room: "101", plan: "Leaves", planFor: day(0), state: "To clean", who: "Tom Reed" });
      const other = rooms?.add({ room: "102", plan: "Leaves", planFor: day(0), state: "To clean", who: "Leo Berg" }) as { id: string };
      asks?.add({ what: "More towels", room: other.id });
      const old = asks?.add({ what: "A taxi at six", done: true, on: `${day(-20)}T18:00` }) as { id: string };
      await drawn();
      await by.open("asks", old.id);
      expect(by.text("#asks-past")).toContain("A taxi at six");
      await by.press("Rooms");
      await by.press("Only mine");
      expect(by.text("#rooms")).not.toContain("102");
      await by.open("rooms", other.id);
      expect(by.text("#room h2")).toBe("Room 102");
    });
  });
  it("Client work: the client of a colleague, from their job, with Only mine on", { timeout: 60_000 }, async () => {
    await use(clientwork, async (by) => {
      const { clients, jobs } = by.kept;
      const own = clients?.add({ client: "Corner Books", who: "Tom Reed" }) as { id: string };
      const c = clients?.add({ client: "Lake Hotel", who: "Leo Berg" }) as { id: string };
      const j = jobs?.add({ job: "Payroll", client: c.id, due: day(4), who: "Leo Berg", state: "With us" }) as { id: string };
      await drawn();
      await by.press("Only mine");
      await by.open("jobs", j.id);
      await by.press("Lake Hotel");
      expect(by.text("#client-name")).toBe("Lake Hotel");
      by.kept.clients?.remove(own.id);
      await drawn();
      expect(by.text("#client-name")).toBe("Lake Hotel");
    });
  });
  it("Front desk, Launch check, Access desk and Courses: what is a colleague's, from Mini's search, with Only mine on", { timeout: 90_000 }, async () => {
    const mine = { "app:me": "Tom Reed", "app:mine": true };
    await use(frontdesk, async (by) => {
      const n = by.kept.notes?.add({ what: "Ring the plumber", who: "Leo Berg" }) as { id: string };
      await by.open("notes", n.id);
      expect(by.text("#notes")).toContain("Ring the plumber");
    }, mine);
    await use(launch, async (by) => {
      const l = by.kept.launches?.add({ name: "Shop", day: day(9) }) as { id: string };
      const a = by.kept.areas?.add({ launch: l.id, name: "Prices", who: "Leo Berg" }) as { id: string };
      await by.open("areas", a.id);
      expect(by.text("#areas")).toContain("Prices");
    }, mine);
    await use(access, async (by) => {
      const s = by.kept.systems?.add({ name: "Till", owner: "Leo Berg" }) as { id: string };
      const r = by.kept.asks?.add({ title: "Till for Mina Park", who: "Mina Park", system: s.id, why: "Work", askedBy: "Mina Park", state: "Waiting" }) as { id: string };
      await by.open("asks", r.id);
      expect(by.text("#waiting")).toContain("Till for Mina Park");
    }, mine);
    await use(courses, async (by) => {
      const c = by.kept.courses?.add({ course: "First aid" }) as { id: string };
      const s = by.kept.sessions?.add({ title: "First aid", course: c.id, at: `${day(-3)}T09:00`, places: 5, trainer: "Leo Berg" }) as { id: string };
      await by.open("sessions", s.id);
      expect(by.text("#over")).toContain("First aid");
    }, mine);
  });
});
