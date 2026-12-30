import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import type { ScheduleVersionId, SeasonId, UserId } from "@/domain/ids";
import { generate } from "@/domain/scheduler/generate";
import * as schema from "../schema";
import { game, slot } from "../schema/game";
import { scheduleVersion } from "../schema/schedule";
import { removeScheduleWorld, scheduleWorld } from "../test/schedule-world";
import { closePool, inRolledBackDb } from "../test/transaction";
import { declareRainout } from "./rainout-declare";
import {
  type Db,
  loadSchedulerInput,
  loadVersion,
  publishVersion,
  saveVersion,
} from "./schedule";

const clients: Client[] = [];
const connect = async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  clients.push(client);
  return drizzle({ client, schema, casing: "snake_case" });
};
afterAll(async () => {
  await Promise.all(clients.map((c) => c.end()));
  await closePool();
});

/** A published season: five rounds on the world's Sundays. */
async function publishedSeason(db: Db, seasonId: SeasonId, adminId: UserId) {
  const loaded = await loadSchedulerInput(db, seasonId, {
    rounds: 5,
    reservePerDay: 2,
    seed: 7,
  });
  if (!loaded.ok) throw new Error(loaded.error);
  const v1 = await saveVersion(db, {
    seasonId,
    input: loaded.value,
    schedule: generate(loaded.value),
    origin: "generated",
  });
  const published = await publishVersion(db, v1, adminId);
  if (!published.ok) throw new Error(published.error);
  return v1;
}

/** Games the published schedule still has in called-off slots. */
async function gamesInCalledOffSlots(db: Db, seasonId: SeasonId) {
  return db
    .select({ id: game.id })
    .from(game)
    .innerJoin(slot, eq(game.slotId, slot.id))
    .where(and(eq(game.seasonId, seasonId), eq(slot.status, "cancelled")));
}

const parentOf = async (db: Db, id: ScheduleVersionId) =>
  (
    await db
      .select({ parent: scheduleVersion.parentVersionId })
      .from(scheduleVersion)
      .where(eq(scheduleVersion.id, id))
  )[0]?.parent;

/** Before every game day of the test season, whenever the tests run. */
const BEFORE = new Date("2027-04-01T12:00:00Z");

/** Gives the first `count` games of a day a final score; returns their ids. */
async function finishGames(
  db: Db,
  seasonId: SeasonId,
  date: string,
  count: number,
) {
  const rows = await db
    .select({ id: game.id, slotId: game.slotId, startsAt: slot.startsAt })
    .from(game)
    .innerJoin(slot, eq(game.slotId, slot.id))
    .where(eq(game.seasonId, seasonId));
  const day = rows
    .filter((r) => r.startsAt.toISOString().startsWith(date))
    .slice(0, count);
  for (const { id } of day)
    await db
      .update(game)
      .set({
        status: "final",
        scoreA: 5,
        scoreB: 3,
        finalizedAt: new Date(`${date}T20:00:00Z`),
      })
      .where(eq(game.id, id));
  return day;
}

describe("a day with finished games", () => {
  it("refuses a day whose games all have a result, and cancels nothing", () =>
    inRolledBackDb(async (db) => {
      const w = await scheduleWorld(db);
      const [admin] = w.admins;
      await publishedSeason(db, w.seasonId, admin);
      const done = await finishGames(db, w.seasonId, "2027-04-11", 99);
      expect(done.length).toBeGreaterThan(0);
      expect(
        await declareRainout(db, {
          seasonId: w.seasonId,
          date: "2027-04-11",
          actorId: admin,
          now: new Date("2027-04-14T12:00:00Z"),
        }),
      ).toEqual({ ok: false, error: "played" });
      expect(await gamesInCalledOffSlots(db, w.seasonId)).toEqual([]);
    }));

  it("moves only the games without a result, to days still to come", () =>
    inRolledBackDb(async (db) => {
      const w = await scheduleWorld(db);
      const [admin] = w.admins;
      await publishedSeason(db, w.seasonId, admin);
      const [finished] = await finishGames(db, w.seasonId, "2027-04-11", 1);
      const declared = await declareRainout(db, {
        seasonId: w.seasonId,
        date: "2027-04-11",
        actorId: admin,
        // Recorded a week late: that day's own makeup slots are gone too.
        now: new Date("2027-04-18T23:00:00Z"),
      });
      if (!declared.ok) throw new Error(declared.error);
      const [kept] = await db
        .select({ status: slot.status })
        .from(slot)
        .where(eq(slot.id, finished!.slotId!));
      expect(kept?.status).toBe("open");
      const draft = await loadVersion(db, declared.value);
      const dateOf = new Map(draft!.input.slots.map((s) => [s.id, s.date]));
      const before = await db
        .select({ id: game.id, slotId: game.slotId })
        .from(game)
        .innerJoin(slot, eq(game.slotId, slot.id))
        .where(
          and(eq(game.seasonId, w.seasonId), eq(slot.status, "cancelled")),
        );
      expect(before.length).toBeGreaterThan(0);
      expect((await publishVersion(db, declared.value, admin)).ok).toBe(true);
      const after = await db
        .select({ id: game.id, slotId: game.slotId })
        .from(game)
        .where(eq(game.seasonId, w.seasonId));
      const slotOf = new Map(after.map((g) => [g.id, g.slotId]));
      expect(slotOf.get(finished!.id)).toBe(finished!.slotId);
      for (const { id } of before) {
        const to = slotOf.get(id);
        if (to) expect(dateOf.get(to)! > "2027-04-18").toBe(true);
      }
    }));
});

describe("two rainy days in one weekend", () => {
  it("builds the second day's draft on the first, so both publish and keep every makeup", () =>
    inRolledBackDb(async (db) => {
      const w = await scheduleWorld(db);
      const [admin] = w.admins;
      const v1 = await publishedSeason(db, w.seasonId, admin);

      const saturday = await declareRainout(db, {
        seasonId: w.seasonId,
        date: "2027-04-11",
        actorId: admin,
        now: BEFORE,
      });
      const sunday = await declareRainout(db, {
        seasonId: w.seasonId,
        date: "2027-04-18",
        actorId: admin,
        now: BEFORE,
      });
      if (!saturday.ok || !sunday.ok) throw new Error("not declared");
      expect(await parentOf(db, saturday.value)).toBe(v1);
      expect(await parentOf(db, sunday.value)).toBe(saturday.value);

      // Published in order, neither is refused as stale or undoes the other.
      expect((await publishVersion(db, saturday.value, admin)).ok).toBe(true);
      expect((await publishVersion(db, sunday.value, admin)).ok).toBe(true);
      expect(await gamesInCalledOffSlots(db, w.seasonId)).toEqual([]);
    }));

  it("says a day is already rained out, and refuses a day with no games", () =>
    inRolledBackDb(async (db) => {
      const w = await scheduleWorld(db);
      const [admin] = w.admins;
      expect(
        await declareRainout(db, {
          seasonId: w.seasonId,
          date: "2027-04-11",
          actorId: admin,
          now: BEFORE,
        }),
      ).toEqual({ ok: false, error: "no_published" });
      await publishedSeason(db, w.seasonId, admin);
      const day = {
        seasonId: w.seasonId,
        date: "2027-04-11",
        actorId: admin,
        now: BEFORE,
      };
      expect((await declareRainout(db, day)).ok).toBe(true);
      expect(await declareRainout(db, day)).toEqual({
        ok: false,
        error: "already",
      });
      expect(await declareRainout(db, { ...day, date: "2027-04-12" })).toEqual({
        ok: false,
        error: "no_games",
      });
    }));

  it("chains two days confirmed at the same moment by two people", async () => {
    const setup = await connect();
    const w = await scheduleWorld(setup);
    try {
      const [a, b] = w.admins;
      await publishedSeason(setup, w.seasonId, a);
      const [one, two] = [await connect(), await connect()];
      const [saturday, sunday] = await Promise.all([
        one.transaction((tx) =>
          declareRainout(tx, {
            seasonId: w.seasonId,
            date: "2027-04-11",
            actorId: a,
            now: BEFORE,
          }),
        ),
        two.transaction((tx) =>
          declareRainout(tx, {
            seasonId: w.seasonId,
            date: "2027-04-18",
            actorId: b,
            now: BEFORE,
          }),
        ),
      ]);
      if (!saturday.ok || !sunday.ok) throw new Error("not declared");
      // Whichever went second built on the first.
      const parents = [
        await parentOf(setup, saturday.value),
        await parentOf(setup, sunday.value),
      ];
      expect(
        parents.includes(saturday.value) || parents.includes(sunday.value),
      ).toBe(true);
      const last = parents.includes(saturday.value)
        ? sunday.value
        : saturday.value;
      expect((await publishVersion(setup, last, a)).ok).toBe(true);
      expect(await gamesInCalledOffSlots(setup, w.seasonId)).toEqual([]);
    } finally {
      await removeScheduleWorld(setup, w);
    }
  });
});
