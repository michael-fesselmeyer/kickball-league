type Slots = { slots: readonly { id: string; date: string }[] };
type Games = { games: readonly { slotId: string | null }[] };

/**
 * The game days that can still be called off: those with at least one game
 * that has no result. A past day stays listed until its games have results,
 * so a rain-out nobody recorded on the night can be recorded later.
 */
export function rainoutDates(
  input: Slots,
  schedule: Games,
  finishedSlots: ReadonlySet<string>,
): string[] {
  const dateOf = new Map(input.slots.map((s) => [s.id, s.date]));
  return [
    ...new Set(
      schedule.games.flatMap((g) => {
        if (!g.slotId || finishedSlots.has(g.slotId)) return [];
        const date = dateOf.get(g.slotId);
        return date ? [date] : [];
      }),
    ),
  ].sort();
}

/** The day's slots a rain-out cancels: all but those of finished games. */
export function rainoutSlotIds(
  input: Slots,
  date: string,
  finishedSlots: ReadonlySet<string>,
): string[] {
  return input.slots
    .filter((s) => s.date === date && !finishedSlots.has(s.id))
    .map((s) => s.id);
}

/** Makeups go after the rained-out day, and never on a day already begun. */
export const makeupsAfter = (date: string, today: string): string =>
  date > today ? date : today;
