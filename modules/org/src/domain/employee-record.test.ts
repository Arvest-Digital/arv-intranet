import { EmployeeId, UserId } from '@arv/kernel';
import { Either } from 'effect';
import { describe, expect, it } from 'vitest';
import type { IsoWeekday } from './calendar';
import {
  checkVersion,
  DEFAULT_WORKING_DAY_START,
  EmployeeRecord,
  EmployeeRecordVersionConflict,
  type EmployeeTermsInput,
  isIncomplete,
  validateEmployeeTerms,
  WORKING_DAY_RESERVE_MINUTES,
  workingDayEnd,
} from './employee-record';
import {
  InvalidEmployeeRecord,
  WorkingDayEndsAfterMidnight,
  WorkingDayStartOffQuarterHour,
} from './errors';

/** `hh:mm` → minutes from midnight. */
const at = (time: string): number => {
  const [h, m] = time.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

const valid: EmployeeTermsInput = {
  contractMinutes: 40 * 60,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2026-11-02',
  employmentEnd: null,
};

/** The `_tag`s of the rules `input` breaks, or `[]` when it is valid. */
const brokenRules = (input: EmployeeTermsInput): ReadonlyArray<string> => {
  const result = validateEmployeeTerms(input);
  if (Either.isRight(result)) return [];
  expect(result.left).toBeInstanceOf(InvalidEmployeeRecord);
  return result.left.violations.map((v) => v._tag);
};

describe('validateEmployeeTerms (AC-20)', () => {
  it.each<[string, Partial<EmployeeTermsInput>, ReadonlyArray<string>]>([
    ['zero contract hours', { contractMinutes: 0 }, ['ContractHoursOutOfRange']],
    ['negative contract hours', { contractMinutes: -8 * 60 }, ['ContractHoursOutOfRange']],
    ['61 contract hours', { contractMinutes: 61 * 60 }, ['ContractHoursOutOfRange']],
    ['a minute over 60 hours', { contractMinutes: 3601 }, ['ContractHoursOutOfRange']],
    ['a fraction of a minute', { contractMinutes: 2400.5 }, ['ContractHoursOutOfRange']],
    ['no working day', { workingDays: [] }, ['NoWorkingDay']],
    [
      'end before start',
      { employmentStart: '2026-11-02', employmentEnd: '2026-11-01' },
      ['EmploymentEndsBeforeStart'],
    ],
    [
      'every rule at once',
      { contractMinutes: 0, workingDays: [], employmentEnd: '2026-01-01' },
      ['ContractHoursOutOfRange', 'NoWorkingDay', 'EmploymentEndsBeforeStart'],
    ],
    ['one minute a week', { contractMinutes: 1 }, []],
    ['exactly 60 hours', { contractMinutes: 60 * 60 }, []],
    [
      '24 hours Monday to Wednesday (AC-19)',
      { contractMinutes: 24 * 60, workingDays: [1, 2, 3] },
      [],
    ],
    ['a single working day', { contractMinutes: 8 * 60, workingDays: [7] }, []],
    ['end on the start day', { employmentEnd: '2026-11-02' }, []],
    ['end after start', { employmentEnd: '2027-03-31' }, []],
    ['no contract hours yet (incomplete, not invalid)', { contractMinutes: null }, []],
    ['no start date yet, with an end', { employmentStart: null, employmentEnd: '2026-01-01' }, []],
  ])('%s', (_, change, rules) => {
    expect(brokenRules({ ...valid, ...change })).toEqual(rules);
  });

  it('defaults missing working days to Monday–Friday (AC-06)', () => {
    const { workingDays: _, ...withoutDays } = valid;
    expect(validateEmployeeTerms(withoutDays)).toEqual(
      Either.right({ ...withoutDays, workingDays: [1, 2, 3, 4, 5], workingDayStart: 540 }),
    );
  });

  it('returns working days sorted, each once', () => {
    const result = validateEmployeeTerms({ ...valid, workingDays: [5, 1, 3, 1] });
    expect(Either.map(result, (t) => t.workingDays)).toEqual(Either.right([1, 3, 5]));
  });
});

describe('validateEmployeeTerms — working-day start (AC-27, AC-27b)', () => {
  const startOf = (input: EmployeeTermsInput) =>
    Either.map(validateEmployeeTerms(input), (t) => t.workingDayStart);

  it('starts a new record at 09:00 (540) when no start is given (AC-27)', () => {
    expect(DEFAULT_WORKING_DAY_START).toBe(540);
    expect(startOf(valid)).toEqual(Either.right(540));
    expect(startOf({ ...valid, workingDayStart: undefined })).toEqual(Either.right(540));
  });

  it('keeps a start set otherwise: 08:00 with 40 h over 5 days has the window 08:00–17:00 (AC-27)', () => {
    const result = validateEmployeeTerms({ ...valid, workingDayStart: at('08:00') });
    expect(Either.map(result, workingDayEnd)).toEqual(Either.right(at('17:00')));
    expect(Either.map(result, (t) => t.contractMinutes)).toEqual(Either.right(2400));
  });

  // Rule table: [case, change to the 40 h / Monday–Friday record (8 h a day), broken rules].
  it.each<[string, Partial<EmployeeTermsInput>, ReadonlyArray<string>]>([
    ['00:00', { workingDayStart: 0 }, []],
    ['08:00 (AC-27)', { workingDayStart: at('08:00') }, []],
    ['09:15, on a step', { workingDayStart: at('09:15') }, []],
    [
      '09:05, off a step (AC-27b)',
      { workingDayStart: at('09:05') },
      ['WorkingDayStartOffQuarterHour'],
    ],
    ['09:00 and a half minute', { workingDayStart: 540.5 }, ['WorkingDayStartOffQuarterHour']],
    ['before 00:00', { workingDayStart: -15 }, ['WorkingDayStartOffQuarterHour']],
    ['after 24:00', { workingDayStart: 1455 }, ['WorkingDayStartOffQuarterHour']],
    [
      'no contract hours yet: 24:00 is not a start',
      { contractMinutes: null, workingDayStart: 1440 },
      ['WorkingDayStartOffQuarterHour'],
    ],
    // The window includes the reserve hour (working-day-lunch AC-10): start + 8 h + 1 h ≤ 24:00.
    ['15:00 + 8 h + 1 h ends exactly at 24:00', { workingDayStart: at('15:00') }, []],
    [
      '15:15 + 8 h + 1 h ends at 24:15 (AC-10)',
      { workingDayStart: at('15:15') },
      ['WorkingDayEndsAfterMidnight'],
    ],
    [
      '16:00 + 8 h ended at 24:00 before the reserve hour; now at 25:00',
      { workingDayStart: at('16:00') },
      ['WorkingDayEndsAfterMidnight'],
    ],
    [
      '17:00 + 8 h + 1 h ends at 26:00 (AC-27b)',
      { workingDayStart: at('17:00') },
      ['WorkingDayEndsAfterMidnight'],
    ],
    [
      '09:00 + 6 h 24 min (32 h over 5 days) + 1 h ends at 16:24, off a step (AC-27b)',
      { contractMinutes: 32 * 60 },
      [],
    ],
    [
      '16:36 + 6 h 24 min + 1 h: start off a step, though it would end at 24:00',
      { contractMinutes: 32 * 60, workingDayStart: at('16:36') },
      ['WorkingDayStartOffQuarterHour'],
    ],
    [
      '16:30 + 6 h 24 min + 1 h ends at 23:54',
      { contractMinutes: 32 * 60, workingDayStart: at('16:30') },
      [],
    ],
    [
      '16:45 + 6 h 24 min + 1 h ends at 24:09',
      { contractMinutes: 32 * 60, workingDayStart: at('16:45') },
      ['WorkingDayEndsAfterMidnight'],
    ],
    [
      '09:00 + 40 h on one day can never end by 24:00',
      { workingDays: [1] },
      ['WorkingDayEndsAfterMidnight'],
    ],
    [
      'no contract hours yet: only the step rule (23:45 accepted)',
      { contractMinutes: null, workingDayStart: at('23:45') },
      [],
    ],
    [
      'no contract hours yet: off a step still refused',
      { contractMinutes: null, workingDayStart: at('09:10') },
      ['WorkingDayStartOffQuarterHour'],
    ],
    [
      'broken contract hours: the end rule waits for valid hours',
      { contractMinutes: 61 * 60, workingDayStart: at('23:00') },
      ['ContractHoursOutOfRange'],
    ],
    [
      'no working day: the end rule waits for a working day',
      { workingDays: [], workingDayStart: at('23:00') },
      ['NoWorkingDay'],
    ],
    [
      'reported with the AC-20 rules at once',
      { employmentEnd: '2026-01-01', workingDayStart: at('09:05') },
      ['EmploymentEndsBeforeStart', 'WorkingDayStartOffQuarterHour'],
    ],
  ])('%s', (_, change, rules) => {
    expect(brokenRules({ ...valid, ...change })).toEqual(rules);
  });

  it('names the start and the computed window end it refuses (AC-27b)', () => {
    const result = validateEmployeeTerms({ ...valid, workingDayStart: at('17:00') });
    expect(result).toEqual(
      Either.left(
        new InvalidEmployeeRecord({
          violations: [
            new WorkingDayEndsAfterMidnight({
              workingDayStart: at('17:00'),
              workingDayEnd: at('26:00'),
            }),
          ],
        }),
      ),
    );
  });

  it('names the off-step start it refuses (AC-27b)', () => {
    const result = validateEmployeeTerms({ ...valid, workingDayStart: 545 });
    expect(result).toEqual(
      Either.left(
        new InvalidEmployeeRecord({
          violations: [new WorkingDayStartOffQuarterHour({ workingDayStart: 545 })],
        }),
      ),
    );
  });
});

describe('validateEmployeeTerms — a record stored past 24:00 (T14 review, T18)', () => {
  // 60 h over 3 days from the 09:00 every record got before stage 3: the window ends at 30:00.
  const stored = { contractMinutes: 60 * 60, workingDays: [1, 2, 3] as IsoWeekday[] };
  const legacy: EmployeeTermsInput = { ...valid, ...stored, workingDayStart: at('09:00') };
  const storedHours = { ...stored, workingDayStart: at('09:00') };

  it('takes an edit that leaves the start, hours and days as stored', () => {
    expect(Either.isRight(validateEmployeeTerms(legacy, storedHours))).toBe(true);
    // Same days resent in another order are the same days.
    expect(
      Either.isRight(validateEmployeeTerms({ ...legacy, workingDays: [3, 2, 1] }, storedHours)),
    ).toBe(true);
  });

  it.each<[string, Partial<EmployeeTermsInput>]>([
    ['the start moves but still ends after 24:00', { workingDayStart: at('08:00') }],
    ['the hours change', { contractMinutes: 59 * 60 }],
    ['the days change', { workingDays: [1, 2, 4] }],
  ])('checks «ends by 24:00» again when %s', (_, change) => {
    const result = validateEmployeeTerms({ ...legacy, ...change }, storedHours);
    expect(Either.isLeft(result) && result.left.violations.map((v) => v._tag)).toEqual([
      'WorkingDayEndsAfterMidnight',
    ]);
  });

  it('saves once the start is early enough: 03:00 + 20 h + 1 h ends at 24:00', () => {
    expect(
      Either.isRight(
        validateEmployeeTerms({ ...legacy, workingDayStart: at('03:00') }, storedHours),
      ),
    ).toBe(true);
    expect(brokenRules({ ...legacy, workingDayStart: at('04:00') })).toEqual([
      'WorkingDayEndsAfterMidnight',
    ]);
  });

  it('still refuses the same terms on a new record', () => {
    expect(brokenRules(legacy)).toEqual(['WorkingDayEndsAfterMidnight']);
  });
});

describe('validateEmployeeTerms — stored before the reserve hour (working-day-lunch Q3)', () => {
  // 15:15 + 8 h ended at 23:15 and saved; with the reserve hour the window ends at 24:15.
  const storedHours = {
    contractMinutes: 40 * 60,
    workingDays: [1, 2, 3, 4, 5] as IsoWeekday[],
    workingDayStart: at('15:15'),
  };
  const stored: EmployeeTermsInput = { ...valid, ...storedHours };

  it('keeps saving unchanged stored hours past the new limit (rename, dates)', () => {
    expect(Either.isRight(validateEmployeeTerms(stored, storedHours))).toBe(true);
    expect(
      Either.isRight(
        validateEmployeeTerms({ ...stored, employmentEnd: '2027-06-30' }, storedHours),
      ),
    ).toBe(true);
  });

  it.each<[string, Partial<EmployeeTermsInput>]>([
    ['the start moves later', { workingDayStart: at('15:30') }],
    ['the hours change', { contractMinutes: 39 * 60 }],
    ['the days change', { workingDays: [1, 2, 3, 4, 6] }],
  ])('refuses changed hours still ending after 24:00 when %s', (_, change) => {
    const result = validateEmployeeTerms({ ...stored, ...change }, storedHours);
    expect(Either.isLeft(result) && result.left.violations.map((v) => v._tag)).toEqual([
      'WorkingDayEndsAfterMidnight',
    ]);
  });

  it('refuses the same hours on a new record (AC-10)', () => {
    expect(brokenRules(stored)).toEqual(['WorkingDayEndsAfterMidnight']);
  });
});

describe('workingDayEnd: start + capacity + the reserve hour (AC-27, working-day-lunch AC-01)', () => {
  it('reserves 60 minutes for everyone', () => {
    expect(WORKING_DAY_RESERVE_MINUTES).toBe(60);
  });

  it.each<[string, number | null, ReadonlyArray<IsoWeekday>, number, number | null]>([
    ['40 h over 5 days from 09:00', 2400, [1, 2, 3, 4, 5], 540, at('18:00')],
    ['20 h over 5 days from 09:00', 1200, [1, 2, 3, 4, 5], 540, at('14:00')],
    ['32 h over 5 days from 09:00, off a step', 1920, [1, 2, 3, 4, 5], 540, at('16:24')],
    ['25 h over 3 days from 09:00, exact', 1500, [1, 2, 3], 540, 540 + 500 + 60],
    ['40 h over 5 days from 15:00 ends at 24:00', 2400, [1, 2, 3, 4, 5], at('15:00'), 1440],
    ['no contract hours', null, [1, 2, 3, 4, 5], 540, null],
    ['no working day', 2400, [], 540, null],
  ])('%s', (_, contractMinutes, workingDays, workingDayStart, expected) => {
    expect(workingDayEnd({ contractMinutes, workingDays, workingDayStart })).toBe(expected);
  });
});

describe('isIncomplete (AC-06)', () => {
  it.each([
    [2400, '2026-11-02', false],
    [null, '2026-11-02', true],
    [2400, null, true],
    [null, null, true],
  ] as const)('contract %s, start %s → %s', (contractMinutes, employmentStart, expected) => {
    expect(isIncomplete({ contractMinutes, employmentStart })).toBe(expected);
  });
});

const record = (overrides: Partial<ConstructorParameters<typeof EmployeeRecord>[0]> = {}) =>
  new EmployeeRecord({
    id: EmployeeId.make('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'),
    fullName: 'Anna Smith',
    userId: null,
    teamId: null,
    contractMinutes: 2400,
    workingDays: [1, 2, 3, 4, 5],
    employmentStart: '2026-11-02',
    employmentEnd: null,
    workingDayStart: 540,
    version: 1,
    lastChangedBy: UserId.make('6f1c1f0e-4d6a-4b8e-9b3a-2f0a3c5d7e91'),
    lastChangedAt: new Date('2026-11-01T10:00:00Z'),
    createdAt: new Date('2026-11-01T10:00:00Z'),
    ...overrides,
  });

describe('EmployeeRecord', () => {
  it('is incomplete without contract hours or a start date, but not without a team (AC-06)', () => {
    expect(record().isIncomplete).toBe(false);
    expect(record({ contractMinutes: null }).isIncomplete).toBe(true);
    expect(record({ employmentStart: null }).isIncomplete).toBe(true);
    expect(record({ teamId: null }).isIncomplete).toBe(false);
  });

  it('has its window from the start to start + daily capacity + 1 h, computed (AC-27)', () => {
    expect(record().workingDayEnd).toBe(at('18:00'));
    expect(record({ workingDayStart: at('08:00') }).workingDayEnd).toBe(at('17:00'));
    expect(record({ contractMinutes: null }).workingDayEnd).toBeNull();
  });

  it.each<[string, Partial<ConstructorParameters<typeof EmployeeRecord>[0]>]>([
    ['zero contract minutes', { contractMinutes: 0 }],
    ['over 60 hours', { contractMinutes: 3601 }],
    ['no working day', { workingDays: [] }],
    ['a repeated working day', { workingDays: [1, 1] }],
    ['a weekday outside 1–7', { workingDays: [8 as IsoWeekday] }],
    ['an impossible date', { employmentStart: '2026-02-30' }],
    ['version 0', { version: 0 }],
    ['a working-day start off a 15-minute step', { workingDayStart: 545 }],
    ['a working-day start after 24:00', { workingDayStart: 1455 }],
    ['a working-day start at 24:00', { workingDayStart: 1440 }],
  ])('refuses to hold %s', (_, overrides) => {
    expect(() => record(overrides)).toThrow();
  });
});

describe('checkVersion', () => {
  it('passes the record at the expected version', () => {
    const current = record({ version: 3 });
    expect(checkVersion(current, 3)).toEqual(Either.right(current));
  });

  it('fails with the current record when it changed meanwhile', () => {
    const current = record({ version: 4 });
    const result = checkVersion(current, 3);
    expect(Either.isLeft(result)).toBe(true);
    if (Either.isLeft(result)) {
      expect(result.left).toBeInstanceOf(EmployeeRecordVersionConflict);
      expect(result.left.current).toBe(current);
    }
  });
});
