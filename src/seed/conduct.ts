import { inArray, or } from "drizzle-orm";
import type { Db } from "@/db/queries/schedule";
import { conductAcceptance, conductCode } from "@/db/schema/conduct";
import type { LeagueId, UserId } from "@/domain/ids";

/**
 * The seed writes no code of conduct, but someone trying the demo may
 * publish one, and players then accept it for a season. Both hold on to
 * their league, season and people, so they go before a reseed replaces them.
 */
export async function removeConduct(
  db: Db,
  {
    leagueIds,
    userIds = [],
  }: { leagueIds: readonly LeagueId[]; userIds?: readonly UserId[] },
): Promise<void> {
  const codes = db
    .select({ id: conductCode.id })
    .from(conductCode)
    .where(inArray(conductCode.leagueId, [...leagueIds]));
  await db
    .delete(conductAcceptance)
    .where(
      or(
        inArray(conductAcceptance.codeId, codes),
        inArray(conductAcceptance.userId, [...userIds]),
      ),
    );
  await db
    .delete(conductCode)
    .where(inArray(conductCode.leagueId, [...leagueIds]));
}
