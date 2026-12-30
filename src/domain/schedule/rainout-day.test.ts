import { describe, expect, it } from "vitest";
import { makeupsAfter, rainoutDates, rainoutSlotIds } from "./rainout-day";

const input = {
  slots: [
    { id: "s3", date: "2027-04-18" },
    { id: "s1", date: "2027-04-11" },
    { id: "s2", date: "2027-04-11" },
    { id: "spare", date: "2027-04-11" },
    { id: "empty", date: "2027-04-25" },
  ],
};
const schedule = {
  games: [
    { slotId: "s1" },
    { slotId: "s2" },
    { slotId: "s3" },
    { slotId: null },
  ],
};

describe("rainoutDates", () => {
  it("lists the days with a game, in order, and never an empty day", () => {
    expect(rainoutDates(input, schedule, new Set())).toEqual([
      "2027-04-11",
      "2027-04-18",
    ]);
  });

  it("keeps a day with one game still without a result", () => {
    expect(rainoutDates(input, schedule, new Set(["s1"]))).toContain(
      "2027-04-11",
    );
  });

  it("drops a day whose games all have a result", () => {
    expect(rainoutDates(input, schedule, new Set(["s1", "s2"]))).toEqual([
      "2027-04-18",
    ]);
  });
});

describe("rainoutSlotIds", () => {
  it("cancels the day's slots except those of finished games", () => {
    expect(rainoutSlotIds(input, "2027-04-11", new Set(["s1"]))).toEqual([
      "s2",
      "spare",
    ]);
  });
});

describe("makeupsAfter", () => {
  it("never places a makeup before today", () => {
    expect(makeupsAfter("2027-04-11", "2027-04-20")).toBe("2027-04-20");
    expect(makeupsAfter("2027-04-18", "2027-04-11")).toBe("2027-04-18");
  });
});
