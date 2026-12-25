// @vitest-environment happy-dom
// "Add a booking to Trips": the script run in a page, then what the Browser makes of its answer.
import { afterEach, describe, expect, it } from "vitest";
import { hasBooking, needsLines, readPageBookings } from "./pageBooking";
import { pageBookingScript } from "./pageBookingScript";

const answer = (html: string, ld?: unknown): Record<string, unknown> => {
  document.documentElement.lang = "en";
  document.body.innerHTML = `<style>a, b, strong, span, time { display: inline }</style>${html}`;
  if (ld) { const s = document.createElement("script"); s.type = "application/ld+json"; s.textContent = typeof ld === "string" ? ld : JSON.stringify(ld); document.body.append(s); }
  return new Function(`return (${pageBookingScript()})`)();
};
const read = (html: string, ld?: unknown) => { const got = readPageBookings(answer(html, ld)); if (!got) throw new Error("not read"); return got; };
afterEach(() => { document.body.innerHTML = ""; });

const airport = (name: string, iataCode: string) => ({ "@type": "Airport", name, iataCode });
const flight = (number: string, from: [string, string], to: [string, string], departureTime: string, arrivalTime: string, more = {}) => ({
  "@context": "http://schema.org", "@type": "FlightReservation", reservationNumber: "HX7K2P", reservationStatus: "http://schema.org/ReservationConfirmed",
  underName: { "@type": "Person", name: "Asha Rao", email: "asha@example.com" }, ticketNumber: "0982345678901", programMembership: { memberNumber: "FF99887" },
  reservationFor: { "@type": "Flight", flightNumber: number, airline: { "@type": "Airline", name: "Air India", iataCode: "AI" }, departureAirport: airport(...from), arrivalAirport: airport(...to), departureTime, arrivalTime }, ...more,
});

describe("the page's own reservation data", () => {
  it("reads an overnight flight with both clocks, and never who travels", () => {
    const got = read("<h1>Your trip</h1><p>Departs 22:40, arrives 04:15</p>", flight("AI 121", ["Chennai International Airport", "MAA"], ["Frankfurt Airport", "FRA"], "2027-05-14T22:40:00+05:30", "2027-05-15T04:15:00+02:00"));
    expect(got.bookings).toEqual([{ type: "flight", title: "Flight AI 121, Chennai to Frankfurt", place: "Chennai International Airport", start: "2027-05-14T22:40+05:30", end: "2027-05-15T04:15+02:00", code: "HX7K2P" }]);
    expect(needsLines(got)).toBe(false);
  });
  it("copies nothing about the traveller out of the page", () => {
    const raw = JSON.stringify(answer("<p>Hello</p>", flight("121", ["Chennai", "MAA"], ["Frankfurt", "FRA"], "2027-05-14T22:40:00+05:30", "2027-05-15T04:15:00+02:00")));
    expect(raw).toContain("HX7K2P");
    expect(raw).not.toMatch(/Asha|asha@|0982345678901|FF99887/);
  });
  it("takes several legs in the order they leave, each once, also for two travellers", () => {
    const out = flight("121", ["Chennai", "MAA"], ["Frankfurt", "FRA"], "2027-05-14T22:40:00+05:30", "2027-05-15T04:15:00+02:00"), on = flight("LH 306", ["Frankfurt", "FRA"], ["Pisa", "PSA"], "2027-05-15T07:05:00+02:00", "2027-05-15T08:35:00+02:00");
    expect(read("", [on, out, { ...out, underName: { name: "Ravi" } }]).bookings.map((b) => b.title)).toEqual(["Flight AI 121, Chennai to Frankfurt", "Flight LH 306, Frankfurt to Pisa"]);
  });
  it("opens a package, whose code counts for its parts", () => {
    const got = read("", { "@type": "ReservationPackage", reservationNumber: "PKG881", subReservation: [
      { "@type": "TrainReservation", reservationFor: { "@type": "TrainTrip", trainNumber: "9421", trainName: "Frecciarossa", departureStation: { name: "Pisa Centrale" }, arrivalStation: { name: "Firenze S. M. Novella" }, departureTime: "2027-05-16T09:10", arrivalTime: "2027-05-16T10:00" } },
      { "@type": "LodgingReservation", reservationNumber: "H-204", checkinTime: "2027-05-16T00:00:00+02:00", checkoutTime: "2027-05-19T00:00:00+02:00", reservationFor: { "@type": "LodgingBusiness", name: "Hotel Giotto", telephone: "+39 055 123 4567", address: { streetAddress: "Via Roma 6", postalCode: "50123", addressLocality: "Florence", addressCountry: { name: "Italy" } } } },
    ] });
    expect(got.bookings).toEqual([
      { type: "stay", title: "Hotel Giotto", place: "Via Roma 6, 50123, Florence, Italy", phone: "+39 055 123 4567", start: "2027-05-16", end: "2027-05-19", code: "H-204" },
      { type: "train", title: "Train Frecciarossa 9421, Pisa Centrale to Firenze S. M. Novella", start: "2027-05-16T09:10", end: "2027-05-16T10:00", code: "PKG881" },
    ]);
  });
  it("reads a car, a table and a ticket", () => {
    const got = read("", { "@graph": [
      { "@type": "RentalCarReservation", reservationNumber: "546", provider: { name: "Hertz" }, pickupTime: "2027-05-14T13:00:00+02:00", dropoffTime: "2027-05-17T13:00:00+02:00", pickupLocation: { name: "Pisa Airport", address: "Piazzale D'Ascanio 1" } },
      { "@type": "FoodEstablishmentReservation", startTime: "2027-05-14T20:00:00+02:00", partySize: 2, reservationFor: { name: "Nona's" } },
      { "@type": "EventReservation", reservationNumber: "E1234", reservationFor: { "@type": "MusicEvent", name: "Spring &amp; song", startDate: "2027-05-15T19:30:00+02:00", location: { name: "Teatro Verdi", address: { addressLocality: "Florence" } } } },
    ] });
    expect(got.bookings.map((b) => [b.type, b.title, b.start, b.place])).toEqual([
      ["car", "Rental car, Hertz", "2027-05-14T13:00+02:00", "Pisa Airport, Piazzale D'Ascanio 1"], ["other", "Table at Nona's", "2027-05-14T20:00+02:00", undefined], ["ticket", "Spring & song", "2027-05-15T19:30+02:00", "Teatro Verdi, Florence"],
    ]);
  });
  it("reads the same from the page's elements, and no field of a form", () => {
    const got = read(`<div itemscope itemtype="http://schema.org/FlightReservation"><meta itemprop="reservationNumber" content="HX7K2P">
      <div itemprop="underName" itemscope itemtype="http://schema.org/Person"><meta itemprop="name" content="Asha Rao"></div>
      <div itemprop="reservationFor" itemscope itemtype="http://schema.org/Flight"><meta itemprop="flightNumber" content="306"><div itemprop="airline" itemscope itemtype="http://schema.org/Airline"><meta itemprop="iataCode" content="LH"></div>
      <div itemprop="departureAirport" itemscope itemtype="http://schema.org/Airport"><span itemprop="name">Frankfurt</span></div><div itemprop="arrivalAirport" itemscope itemtype="http://schema.org/Airport"><span itemprop="name">Pisa</span></div>
      <time itemprop="departureTime" datetime="2027-05-15T07:05:00+02:00">07:05</time><input itemprop="arrivalTime" value="2027-05-15T08:35:00+02:00"></div></div>`);
    expect(got.bookings).toEqual([{ type: "flight", title: "Flight LH 306, Frankfurt to Pisa", start: "2027-05-15T07:05+02:00", code: "HX7K2P" }]);
  });
  it("says when a booking is cancelled, and when the page shows another time than its data", () => {
    const f = flight("121", ["Chennai", "MAA"], ["Frankfurt", "FRA"], "2027-05-14T22:40:00+05:30", "2027-05-15T04:15:00+02:00", { reservationStatus: "http://schema.org/ReservationCancelled" });
    expect(read("<p>Departs 23:55</p>", f).bookings[0]).toMatchObject({ off: "cancelled", unseen: true });
    for (const shown of ["Departs 22:40", "10:40 pm", "at 22.40", "Leaves 22h40", "10.40 p.m."]) expect(read(`<p>${shown}</p>`, f).bookings[0]?.unseen, shown).toBeUndefined();
    expect(read("<p>Thank you</p>", f).bookings[0]?.unseen).toBeUndefined();
  });
  it("takes one plain event or a few plain flights, and leaves a list to choose from alone", () => {
    const show = (i: number) => ({ "@type": "Event", name: `Show ${i}`, startDate: `2027-05-1${i}` });
    expect(read("", show(4)).bookings).toHaveLength(1);
    expect(read("", [show(4), show(5)]).bookings).toEqual([]);
    const plain = (i: number) => ({ "@type": "Flight", flightNumber: `AI 12${i}`, departureTime: `2027-05-14T1${i}:00` });
    expect(read("", [plain(1), plain(2)]).bookings.map((b) => b.title)).toEqual(["Flight AI 121", "Flight AI 122"]);
    expect(read("", [1, 2, 3, 4, 5, 6, 7].map(plain)).bookings).toEqual([]);
  });
  it("lives with data that is broken, huge or no data at all", () => {
    expect(read("<p>x</p>", "{ not json").bookings).toEqual([]);
    expect(read("", `<!-- {"@type":"FlightReservation","reservationFor":{"@type":"Flight","flightNumber":"AI 121",},} -->`).bookings).toHaveLength(1);
    expect(read("", [null, 5, { "@type": "FlightReservation" }, { "@type": "FlightReservation", reservationFor: "x" }]).bookings).toEqual([]);
    for (const junk of [null, 5, "x", {}, { url: 5 }]) expect(readPageBookings(junk)).toBeNull();
    expect(readPageBookings({ url: "https://a.example", things: "x", lines: [null, { a: 1 }] })).toEqual({ url: "https://a.example", bookings: [], lines: [] });
  });
});

describe("the lines a person sees", () => {
  const PAGE = `<nav>Flights Hotels</nav><h1>Your booking at Hotel Giotto is confirmed</h1><dl><dt>Check-in</dt><dd>14 May 2027, 15:00</dd><dt>Check-out</dt><dd>17 May 2027</dd></dl>
    <table><tr><th>Booking reference</th><td>HX7K2P</td></tr></table><p hidden>secret</p><p><s>13 May 2027</s></p><footer>Call us 1234567</footer>`;
  it("come as a person reads them, without menus, hidden words and what is crossed out", () => {
    const got = read(PAGE);
    expect(got.lines).toEqual(["Your booking at Hotel Giotto is confirmed", "Check-in: 14 May 2027, 15:00", "Check-out: 17 May 2027", "Booking reference HX7K2P"]);
    expect(hasBooking(got)).toBe(true);
    expect(needsLines(got)).toBe(true);
  });
  it("leave papers, birthdays and cards in the page, with what stands under those words", () => {
    const raw = JSON.stringify(answer(`<p>Booking reference: HX7K2P</p><p>Flight AI 121, 14 May 2027</p><p>Passport number: M1234567</p><div>Passport</div><div>K7654321</div><p>Date of birth 3 March 1990</p>
      <table><tr><th>Name</th><th>Document</th></tr><tr><td>Asha</td><td>Z2345678</td></tr></table><p>Paid with 4111 1111 1111 1111</p><p>Visa **** 4242</p><p>Mastercard ending in 5454</p>
      <p>P&lt;INDRAO&lt;&lt;ASHA&lt;&lt;&lt;&lt;&lt;&lt;</p><form><input value="M9999999"><textarea>M8888888</textarea><select><option>M7777777</option></select></form><p>Thank you</p>`));
    expect(raw).toContain("HX7K2P"); expect(raw).toContain("Thank you");
    expect(raw).not.toMatch(/M1234567|K7654321|1990|Z2345678|4111|4242|5454|INDRAO|M9999999|M8888888|M7777777/);
    // The same rule holds for an answer that a page made up.
    expect(readPageBookings({ url: "https://a.example", lines: ["Passport: M1234567", "Card 4111111111111111", "Gate B12"] })?.lines).toEqual(["Gate B12"]);
  });
  it("keep a booking number that looks like one of a passport, and a long number that is no card", () => {
    expect(read("<p>Booking reference: AB1234567</p><p>Ticket 1234567890123</p><p>Passport not needed</p>").lines).toEqual(["Booking reference: AB1234567", "Ticket 1234567890123"]);
  });
  it("are no booking on a page that is about something else", () => {
    expect(hasBooking(read("<h1>How to bake</h1><p>Written on 3 May 2027</p>"))).toBe(false);
    expect(hasBooking(read("<h1>Flights to Pisa</h1><p>From £29</p>"))).toBe(false);
  });
});
