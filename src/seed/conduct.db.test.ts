import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { acceptConduct, publishConductCode } from "@/db/queries/conduct";
import { conductAcceptance, conductCode } from "@/db/schema/conduct";
import { leagueWorld } from "@/db/test/league-world";
import { closePool, inRolledBackDb } from "@/db/test/transaction";
import { removeConduct } from "./conduct";

afterAll(closePool);

describe("clearing the code of conduct before a reseed", () => {
  it("removes a league's codes and who accepted them, twice over", () =>
    inRolledBackDb(async (db) => {
      const w = await leagueWorld(db);
      const published = await publishConductCode(
        db,
        {
          leagueId: w.leagueId,
          title: "Code of conduct",
          body: "Be kind to refs, neighbors and each other on the field. ".repeat(
            3,
          ),
        },
        w.admin,
      );
      if (!published.ok) throw new Error("not published");
      const [code] = await db
        .select({ sha: conductCode.bodySha256 })
        .from(conductCode)
        .where(eq(conductCode.id, published.value.id));
      const accepted = await acceptConduct(db, {
        leagueId: w.leagueId,
        seasonId: w.season.id,
        userId: w.agent,
        accepted: true,
        shownSha256: code!.sha,
      });
      expect(accepted.ok).toBe(true);

      for (let run = 0; run < 2; run++) {
        await removeConduct(db, {
          leagueIds: [w.leagueId],
          userIds: [w.agent],
        });
        expect(
          await db
            .select({ id: conductAcceptance.id })
            .from(conductAcceptance)
            .where(eq(conductAcceptance.userId, w.agent)),
        ).toEqual([]);
        expect(
          await db
            .select({ id: conductCode.id })
            .from(conductCode)
            .where(eq(conductCode.leagueId, w.leagueId)),
        ).toEqual([]);
      }
    }));
});
