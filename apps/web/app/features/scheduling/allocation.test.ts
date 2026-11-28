import { describe, expect, it } from 'vitest';
import {
  ALLOCATION_MESSAGE,
  effortOf,
  estimateText,
  instantText,
  type OverWeek,
  overlapText,
  prefilledDates,
  ruleErrors,
  START_TIMES,
  termsRuleErrors,
  weekdayDate,
  weekOverDays,
  weekOverHours,
  withEffort,
  workTerms,
  worseText,
} from './allocation';

const week = (overMinutes: number, overbookedDays: ReadonlyArray<string>): OverWeek => ({
  weekStart: '2026-11-23',
  capacityMinutes: 2400,
  allocatedMinutes: 2400 + overMinutes,
  overMinutes,
  overbookedDays,
  existingMinutes: 1600,
  changeMinutes: 800 + overMinutes,
});

describe('overbooking confirm text (schedule-daily-view AC-06)', () => {
  it('names a week within its capacity by its days, never «+0h»', () => {
    const wed = week(0, ['2026-11-25']);
    expect(weekOverHours(wed)).toBeNull();
    expect(weekOverDays(wed)).toBe('Wed');
    expect(weekOverDays(week(0, ['2026-11-25', '2026-11-27']))).toBe('Wed, Fri');
  });

  it('keeps a week’s own hours over, with no days when none are over', () => {
    const over = week(480, []);
    expect(weekOverHours(over)).toBe('+8h');
    expect(weekOverDays(over)).toBeNull();
    expect(weekOverHours(week(90, ['2026-11-25']))).toBe('+1.5h');
  });

  it('counts what the change makes worse', () => {
    expect(worseText(1, 1)).toBe('This change makes 1 day and 1 week worse.');
    expect(worseText(0, 2)).toBe('This change makes 2 weeks worse.');
    expect(worseText(3, 0)).toBe('This change makes 3 days worse.');
    expect(worseText(0, 0)).toBeNull();
  });

  it('reads a day as «Wed 25 Nov»', () => {
    expect(weekdayDate('2026-11-25')).toBe('Wed 25 Nov');
  });
});

describe('prefilledDates', () => {
  const today = '2026-11-18';
  it('keeps dates from today on', () => {
    expect(prefilledDates('2026-11-19', '2026-11-20', today)).toEqual({
      startsOn: '2026-11-19',
      endsOn: '2026-11-20',
    });
  });
  it('moves a past start to today and keeps an end from today on', () => {
    expect(prefilledDates('2026-11-16', '2026-11-18', today)).toEqual({
      startsOn: today,
      endsOn: '2026-11-18',
    });
  });
  it('drops an end before the start', () => {
    expect(prefilledDates('2026-11-16', '2026-11-17', today)).toEqual({
      startsOn: today,
      endsOn: '',
    });
  });
  it('starts today without dates', () => {
    expect(prefilledDates(null, undefined, today)).toEqual({ startsOn: today, endsOn: '' });
  });
});

describe('ruleErrors (schedule-daily-view AC-24, T19)', () => {
  it('puts the interval rules under the time and a time on leave under the project', () => {
    expect(ruleErrors(['interval_end_not_after_start', 'interval_on_leave'], null)).toEqual({
      time: [ALLOCATION_MESSAGE.rules.interval_end_not_after_start],
      projectId: [ALLOCATION_MESSAGE.rules.interval_on_leave],
    });
  });
});

describe('the work form (schedule-effort-allocations D-01)', () => {
  const input = { startsOn: '2026-11-16', startsAt: '10:00', estimate: '20', title: '' };

  it('offers the start in 15-minute steps, 00:00 to 23:45', () => {
    expect(START_TIMES).toHaveLength(96);
    expect(START_TIMES.slice(0, 3)).toEqual(['00:00', '00:15', '00:30']);
    expect(START_TIMES.at(-1)).toBe('23:45');
  });

  it('turns Mon 10:00 + 20 h into the body values, with no title when left blank (AC-01)', () => {
    expect(workTerms(input)).toEqual({
      ok: true,
      terms: { startsOn: '2026-11-16', startsAtMinute: 600, estimateMinutes: 1200, title: null },
    });
    expect(workTerms({ ...input, estimate: '6,25', title: '  Login page  ' })).toEqual({
      ok: true,
      terms: {
        startsOn: '2026-11-16',
        startsAtMinute: 600,
        estimateMinutes: 375,
        title: 'Login page',
      },
    });
  });

  it('refuses an off-step start, an estimate off 0.25 h or not above 0, and a title over 200', () => {
    expect(
      workTerms({ ...input, startsAt: '10:10', estimate: '6.1', title: 'x'.repeat(201) }),
    ).toEqual({
      ok: false,
      errors: {
        time: [ALLOCATION_MESSAGE.startStep],
        estimate: [ALLOCATION_MESSAGE.estimateStep],
        title: [ALLOCATION_MESSAGE.titleTooLong],
      },
    });
    expect(workTerms({ ...input, estimate: '0' })).toEqual({
      ok: false,
      errors: { estimate: [ALLOCATION_MESSAGE.estimatePositive] },
    });
    expect(workTerms({ startsOn: '', startsAt: '24:00', estimate: 'soon', title: '' })).toEqual({
      ok: false,
      errors: {
        startsOn: [ALLOCATION_MESSAGE.date],
        time: [ALLOCATION_MESSAGE.startTime],
        estimate: [ALLOCATION_MESSAGE.estimate],
      },
    });
    expect(workTerms({ ...input, title: 'x'.repeat(200) }).ok).toBe(true);
  });

  it('allows a start before today: the api asks to confirm it (D-09)', () => {
    expect(workTerms({ ...input, startsOn: '2026-01-05' }).ok).toBe(true);
  });

  it('names a computed end as «Wed 14:00» and an estimate as «20h»', () => {
    expect(instantText('2026-11-18', 840)).toBe('Wed 14:00');
    expect(instantText('2026-11-18', 839.6)).toBe('Wed 14:00');
    expect(estimateText(1200)).toBe('20h');
    expect(estimateText(375)).toBe('6.25h');
  });

  it('puts each start + estimate rule under its field (ADR-0001)', () => {
    expect(
      termsRuleErrors(
        [
          'start_off_quarter_hour',
          'estimate_off_quarter_hour',
          'title_too_long',
          'outside_employment_period',
        ],
        '2026-12-15',
      ),
    ).toEqual({
      time: [ALLOCATION_MESSAGE.terms.start_off_quarter_hour],
      estimate: [ALLOCATION_MESSAGE.terms.estimate_off_quarter_hour],
      title: [ALLOCATION_MESSAGE.terms.title_too_long],
      startsOn: [ALLOCATION_MESSAGE.startOutsideEmployment('2026-12-15')],
    });
  });
});

describe('effortOf', () => {
  const base = {
    id: '01933b8e-0000-7000-8000-000000000701',
    project: null,
    away: false,
    segments: [
      { startsOn: '2026-11-16', endsOn: '2026-11-20', startsAtMinute: 540, endsAtMinute: 1020 },
    ],
    minutesPerWeek: [],
    needsAttention: false,
    version: 1,
    lastChangedBy: { id: '01933b8e-0000-7000-8000-000000000201', name: 'Marko Ivanov' },
    lastChangedAt: new Date('2026-11-18T14:32:00Z'),
  };

  it('reads the span, estimate and title the read carried', () => {
    const effort = {
      startsOn: '2026-11-16',
      startsAtMinute: 600,
      endsOn: '2026-11-18',
      endsAtMinute: 840,
      estimateMinutes: 1200,
      title: 'Login page',
    };
    expect(effortOf(withEffort(base, effort))).toEqual(effort);
  });

  it('falls back to the segments: the daily time on each weekday', () => {
    expect(effortOf(base)).toEqual({
      startsOn: '2026-11-16',
      startsAtMinute: 540,
      endsOn: '2026-11-20',
      endsAtMinute: 1020,
      estimateMinutes: 5 * 480,
      title: null,
    });
  });
});

describe('overlapText (schedule-daily-view AC-25)', () => {
  const overlap = (date: string) => ({
    date,
    startMinute: 660,
    endMinute: 720,
    projects: ['Atlas CRM', 'Cobalt billing'] as const,
  });
  it('counts the days booked twice', () => {
    expect(overlapText('Olena', [overlap('2026-11-24')])).toBe(
      'Olena will be booked twice on 1 day.',
    );
    expect(
      overlapText('Olena', [overlap('2026-11-24'), overlap('2026-11-24'), overlap('2026-11-25')]),
    ).toBe('Olena will be booked twice on 2 days.');
    expect(overlapText('Olena', [])).toBeNull();
  });
});
