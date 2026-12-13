import { describe, expect, it } from 'vitest';
import {
  before,
  entryMinutes,
  spanRules,
  startTimer,
  stopAt,
  summaryOf,
  type TimeEntry,
  TimeEntryId,
} from './time-entry';

const MON = '2026-11-16';
const TUE = '2026-11-17';
const at = (date: string, minute: number) => ({ date, minute });
const NOW = at(TUE, 14 * 60);

let n = 0;
const entry = (
  start: [string, number],
  end: [string, number] | null,
  allocationId = 'a',
): TimeEntry => ({
  id: TimeEntryId.make(`01933b8e-0000-7000-8000-${String(++n).padStart(12, '0')}`),
  allocationId,
  employeeId: 'p',
  start: at(...start),
  end: end === null ? null : at(...end),
  version: 1,
});

describe('logged time (planner-tracker D-09)', () => {
  it('takes a span that ends after it starts, by now, without shared time', () => {
    expect(spanRules(at(TUE, 600), at(TUE, 660), NOW, [])).toEqual([]);
    // Across midnight.
    expect(spanRules(at(MON, 23 * 60), at(TUE, 60), NOW, [])).toEqual([]);
  });

  it('refuses a span that is empty, in the future or shares time', () => {
    expect(spanRules(at(TUE, 600), at(TUE, 600), NOW, [])).toEqual(['end_not_after_start']);
    expect(spanRules(at(TUE, 13 * 60), at(TUE, 15 * 60), NOW, [])).toEqual(['in_the_future']);
    const other = entry([TUE, 600], [TUE, 660]);
    expect(spanRules(at(TUE, 630), at(TUE, 700), NOW, [other])).toEqual(['overlaps_logged_time']);
    // Touching is not sharing.
    expect(spanRules(at(TUE, 660), at(TUE, 700), NOW, [other])).toEqual([]);
    // A running timer holds its time up to now.
    const running = entry([TUE, 12 * 60], null);
    expect(spanRules(at(TUE, 13 * 60), at(TUE, 13 * 60 + 30), NOW, [running])).toEqual([
      'overlaps_logged_time',
    ]);
  });

  it('starts a timer at now, stopping the running one; a stop under a minute drops it', () => {
    const running = entry([TUE, 12 * 60], null);
    expect(startTimer([running], NOW)).toEqual({
      stop: { kind: 'close', entry: running, end: NOW },
      start: NOW,
    });
    expect(startTimer([], NOW)).toEqual({ stop: null, start: NOW });
    expect(stopAt(entry([TUE, 14 * 60], null), NOW).kind).toBe('drop');
  });

  it('sums closed entries; the running timer is given by its start', () => {
    const entries = [
      entry([MON, 600], [MON, 700]),
      entry([MON, 23 * 60], [TUE, 30]),
      entry([TUE, 13 * 60], null),
    ];
    expect(summaryOf(entries)).toEqual({ loggedMinutes: 190, runningSince: at(TUE, 13 * 60) });
    expect(entryMinutes(entries[2]!, NOW)).toBe(60);
  });

  it('steps back across midnight', () => {
    expect(before(at(TUE, 20), 30)).toEqual(at(MON, 1430));
  });
});
