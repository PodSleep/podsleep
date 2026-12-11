// PodSleep: pure helpers for the afternoon night check (nightAnalysis.ts). No database, device or file access,
// so they can be tested on their own (tests/night-check.test.mjs).
import type { Side } from '../../db/schedulesSchema.js';

/** How many nights back the daily check looks for nights that were missed. */
export const CATCH_UP_NIGHTS = 7;
/** How many days of check results are kept, so a missed night can be explained later. */
export const HISTORY_DAYS = 14;

export type NightOutcome = { enteredBedAt?: string; leftBedAt?: string; hours: number; outcome: string };
export type SideResult = { ranAt: string; nights: NightOutcome[]; error: string | null; skipped?: string };
/** One check of one side for one night. `night` is the date of the evening the night starts (YYYY-MM-DD). */
export type HistoryEntry = SideResult & { night: string; side: Side; reason: 'last night' | 'catch-up' | 'asked' };

export type CatchUpCandidate = { night: string; hasRecord: boolean; hasReadings: boolean };

/**
 * The earlier nights worth a second look: no sleep record, but readings show someone was in bed,
 * and not already looked at by an earlier catch-up or a check you asked for (so each missed night costs one run).
 */
export const nightsToCatchUp = (candidates: CatchUpCandidate[], side: Side, history: HistoryEntry[]): string[] =>
  candidates
    .filter(({ night, hasRecord, hasReadings }) => !hasRecord && hasReadings
      && !history.some((entry) => entry.side === side && entry.night === night && entry.reason !== 'last night'))
    .map(({ night }) => night);

/** Adds new entries and keeps only the last HISTORY_DAYS days of nights (by night date), oldest first. */
export const addToHistory = (history: HistoryEntry[], added: HistoryEntry[], today: string): HistoryEntry[] => {
  const oldest = new Date(`${today}T00:00:00Z`);
  oldest.setUTCDate(oldest.getUTCDate() - HISTORY_DAYS);
  const cutoff = oldest.toISOString().slice(0, 10);
  return [...history, ...added].filter((entry) => entry.night >= cutoff);
};
