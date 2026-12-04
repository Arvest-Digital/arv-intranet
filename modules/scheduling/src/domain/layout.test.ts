import { describe, expect, it } from 'vitest';
import type { EmploymentTerms } from './capacity';
import {
  type DayPiece,
  estimateUntil,
  flagPiece,
  type Instant,
  layout,
  layoutPastLimits,
  snap,
} from './layout';
import type { WorkCalendar } from './work-calendar';

const MON = '2026-11-16';
const TUE = '2026-11-17';
const WED = '2026-11-18';
const THU = '2026-11-19';
const FRI = '2026-11-20';
const SAT = '2026-11-21';
const NEXT_MON = '2026-11-23';
const NEXT_TUE = '2026-11-24';

const minute = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const at = (date: string, hhmm: string): Instant => ({ date, minute: minute(hhmm) });
const piece = (date: string, from: string, to: string): DayPiece => ({
  date,
  startsAtMinute: minute(from),
  endsAtMinute: minute(to),
});
const hours = (h: number): number => Math.round(h * 60);

const fullTime: EmploymentTerms = {
  contractMinutes: 40 * 60,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
};

const calendar = (overrides: Partial<WorkCalendar> = {}): WorkCalendar => ({
  terms: fullTime,
  holidays: new Set(),
  leaveDays: new Set(),
  workingDayStartMinute: 540,
  reserveMinutes: 60,
  ...overrides,
});

describe('layout', () => {
  it('working-day-lunch D-02: Mon 10:00 + 20 h over 09:00–18:00 → Mon 10–18, Tue 09–18, Wed 09–12', () => {
    expect(layout(at(MON, '10:00'), hours(20), calendar())).toEqual({
      pieces: [
        piece(MON, '10:00', '18:00'),
        piece(TUE, '09:00', '18:00'),
        piece(WED, '09:00', '12:00'),
      ],
      end: at(WED, '12:00'),
      overflowMinutes: 0,
    });
  });

  it('working-day-lunch AC-01: Mon 09:00 + 10 h → Mon 09:00–18:00, Tue 09:00–10:00', () => {
    expect(layout(at(MON, '09:00'), hours(10), calendar())).toEqual({
      pieces: [piece(MON, '09:00', '18:00'), piece(TUE, '09:00', '10:00')],
      end: at(TUE, '10:00'),
      overflowMinutes: 0,
    });
  });

  it('working-day-lunch AC-02: 20 h over 5 days fills 09:00–14:00', () => {
    const cal = calendar({ terms: { ...fullTime, contractMinutes: 20 * 60 } });
    expect(layout(at(MON, '09:00'), hours(5), cal).pieces).toEqual([piece(MON, '09:00', '14:00')]);
  });

  it('a window cut at 24:00 lays out only up to midnight (open question 3)', () => {
    const cal = calendar({ workingDayStartMinute: minute('15:15') });
    expect(layout(at(MON, '15:15'), hours(10), cal).pieces).toEqual([
      piece(MON, '15:15', '24:00'),
      piece(TUE, '15:15', '16:30'),
    ]);
  });

  it.each([
    [
      'skips the weekend',
      calendar(),
      at(FRI, '13:00'),
      hours(8),
      [piece(FRI, '13:00', '18:00'), piece(NEXT_MON, '09:00', '12:00')],
    ],
    [
      'skips a public holiday',
      calendar({ holidays: new Set([TUE]) }),
      at(MON, '09:00'),
      hours(16),
      [piece(MON, '09:00', '18:00'), piece(WED, '09:00', '16:00')],
    ],
    [
      'skips a leave day',
      calendar({ leaveDays: new Set([TUE]) }),
      at(MON, '09:00'),
      hours(16),
      [piece(MON, '09:00', '18:00'), piece(WED, '09:00', '16:00')],
    ],
    [
      'skips a non-working weekday',
      calendar({ terms: { ...fullTime, contractMinutes: 32 * 60, workingDays: [1, 2, 3, 4] } }),
      at(THU, '09:00'),
      hours(16),
      [piece(THU, '09:00', '18:00'), piece(NEXT_MON, '09:00', '16:00')],
    ],
    [
      "follows a part-timer's 6 h 24 min day plus the reserve hour",
      calendar({ terms: { ...fullTime, contractMinutes: 32 * 60 } }),
      at(MON, '09:00'),
      hours(10),
      [piece(MON, '09:00', '16:24'), piece(TUE, '09:00', '11:36')],
    ],
    [
      'starts at the working-day start when the start is before it',
      calendar(),
      at(MON, '07:00'),
      hours(2),
      [piece(MON, '09:00', '11:00')],
    ],
    [
      'continues on the next working day when the start is after working hours',
      calendar(),
      at(MON, '19:00'),
      hours(2),
      [piece(TUE, '09:00', '11:00')],
    ],
    [
      'continues on the next working day when the start is exactly the day end',
      calendar(),
      at(MON, '18:00'),
      hours(2),
      [piece(TUE, '09:00', '11:00')],
    ],
    [
      'continues on the next working day when the start falls on a weekend',
      calendar(),
      at(SAT, '10:00'),
      hours(2),
      [piece(NEXT_MON, '09:00', '11:00')],
    ],
    [
      'starts on the first day of employment when the start is before it',
      calendar({ terms: { ...fullTime, employmentStart: WED } }),
      at(MON, '09:00'),
      hours(4),
      [piece(WED, '09:00', '13:00')],
    ],
    [
      'spans weeks',
      calendar(),
      at(MON, '09:00'),
      hours(52),
      [
        piece(MON, '09:00', '18:00'),
        piece(TUE, '09:00', '18:00'),
        piece(WED, '09:00', '18:00'),
        piece(THU, '09:00', '18:00'),
        piece(FRI, '09:00', '18:00'),
        piece(NEXT_MON, '09:00', '16:00'),
      ],
    ],
  ])('%s', (_, cal, start, estimate, pieces) => {
    const result = layout(start, estimate, cal);
    expect(result.pieces).toEqual(pieces);
    expect(result.overflowMinutes).toBe(0);
    const last = pieces[pieces.length - 1];
    expect(result.end).toEqual({ date: last?.date, minute: last?.endsAtMinute });
  });

  it('ends at the day end, not the next morning, when the estimate fills the day exactly', () => {
    expect(layout(at(MON, '09:00'), hours(9), calendar()).end).toEqual(at(MON, '18:00'));
  });

  it('lays out nothing for a zero estimate and ends at the start', () => {
    expect(layout(at(MON, '18:00'), 0, calendar())).toEqual({
      pieces: [],
      end: at(MON, '18:00'),
      overflowMinutes: 0,
    });
  });

  describe('when working time runs out (employment end, D-17)', () => {
    it('lays out up to the employment end and reports the rest as overflow', () => {
      const cal = calendar({ terms: { ...fullTime, employmentEnd: FRI } });
      expect(layout(at(THU, '09:00'), hours(24), cal)).toEqual({
        pieces: [piece(THU, '09:00', '18:00'), piece(FRI, '09:00', '18:00')],
        end: at(FRI, '18:00'),
        overflowMinutes: hours(6),
      });
    });

    it('reports the whole estimate as overflow when the start is after the employment end', () => {
      const cal = calendar({ terms: { ...fullTime, employmentEnd: FRI } });
      expect(layout(at(NEXT_MON, '09:00'), hours(4), cal)).toEqual({
        pieces: [],
        end: at(NEXT_MON, '09:00'),
        overflowMinutes: hours(4),
      });
    });

    it('reports no overflow when the estimate fits before the employment end', () => {
      const cal = calendar({ terms: { ...fullTime, employmentEnd: FRI } });
      expect(layout(at(THU, '09:00'), hours(16), cal).overflowMinutes).toBe(0);
    });

    it.each([
      ['an incomplete record', calendar({ terms: { ...fullTime, contractMinutes: null } })],
      ['no working days', calendar({ terms: { ...fullTime, workingDays: [] } })],
    ])('reports the whole estimate as overflow for %s instead of searching forever', (_, cal) => {
      expect(layout(at(MON, '09:00'), hours(4), cal)).toEqual({
        pieces: [],
        end: at(MON, '09:00'),
        overflowMinutes: hours(4),
      });
    });
  });

  it.each([
    ['a negative estimate', at(MON, '09:00'), -15],
    ['an estimate off a whole minute', at(MON, '09:00'), 7.5],
    ['a start past 24:00', at(MON, '24:15'), 60],
    ['a start off a whole minute', { date: MON, minute: 600.5 }, 60],
  ])('refuses %s as a defect', (_, start, estimate) => {
    expect(() => layout(start, estimate, calendar())).toThrow(RangeError);
  });
});

describe('layoutPastLimits (ruling 2026-11-28: overflow option B)', () => {
  const flagged = (
    p: DayPiece,
    pastEmploymentEnd = false,
    pastProjectClose = false,
  ): DayPiece & { pastEmploymentEnd: boolean; pastProjectClose: boolean } => ({
    ...p,
    pastEmploymentEnd,
    pastProjectClose,
  });

  it('is the plain layout, unflagged, when nothing runs past a limit', () => {
    expect(layoutPastLimits(at(MON, '10:00'), hours(20), calendar())).toEqual({
      pieces: [
        flagged(piece(MON, '10:00', '18:00')),
        flagged(piece(TUE, '09:00', '18:00')),
        flagged(piece(WED, '09:00', '12:00')),
      ],
      end: at(WED, '12:00'),
      unplacedMinutes: 0,
    });
  });

  it('AC-08: keeps going past the employment end over the usual week and flags those pieces', () => {
    const cal = calendar({ terms: { ...fullTime, employmentEnd: FRI } });
    expect(layoutPastLimits(at(THU, '09:00'), hours(24), cal)).toEqual({
      pieces: [
        flagged(piece(THU, '09:00', '18:00')),
        flagged(piece(FRI, '09:00', '18:00')),
        flagged(piece(NEXT_MON, '09:00', '15:00'), true),
      ],
      end: at(NEXT_MON, '15:00'),
      unplacedMinutes: 0,
    });
  });

  it('still skips holidays and leave past the employment end', () => {
    const cal = calendar({
      terms: { ...fullTime, employmentEnd: FRI },
      holidays: new Set([NEXT_MON]),
      leaveDays: new Set([NEXT_TUE]),
    });
    expect(layoutPastLimits(at(FRI, '09:00'), hours(12), cal).pieces).toEqual([
      flagged(piece(FRI, '09:00', '18:00')),
      flagged(piece('2026-11-25', '09:00', '12:00'), true),
    ]);
  });

  it('lays a start after the employment end out wholly flagged', () => {
    const cal = calendar({ terms: { ...fullTime, employmentEnd: FRI } });
    expect(layoutPastLimits(at(NEXT_MON, '09:00'), hours(4), cal).pieces).toEqual([
      flagged(piece(NEXT_MON, '09:00', '13:00'), true),
    ]);
  });

  it('flags pieces past the project close date', () => {
    expect(layoutPastLimits(at(WED, '09:00'), hours(16), calendar(), WED).pieces).toEqual([
      flagged(piece(WED, '09:00', '18:00')),
      flagged(piece(THU, '09:00', '16:00'), false, true),
    ]);
  });

  it('still reports what no working time can take for an incomplete record', () => {
    const cal = calendar({ terms: { ...fullTime, contractMinutes: null } });
    expect(layoutPastLimits(at(MON, '09:00'), hours(4), cal)).toEqual({
      pieces: [],
      end: at(MON, '09:00'),
      unplacedMinutes: hours(4),
    });
  });

  it('flagPiece flags by date, both limits inclusive', () => {
    const limits = { employmentEnd: TUE, projectCloseDate: WED };
    expect(flagPiece(piece(TUE, '09:00', '10:00'), limits)).toEqual(
      flagged(piece(TUE, '09:00', '10:00')),
    );
    expect(flagPiece(piece(THU, '09:00', '10:00'), limits)).toEqual(
      flagged(piece(THU, '09:00', '10:00'), true, true),
    );
  });
});

describe('estimateUntil', () => {
  it('D-02 inverse: Mon 10:00 → Wed 12:00 over 09:00–18:00 is 20 h', () => {
    expect(estimateUntil(at(MON, '10:00'), at(WED, '12:00'), calendar())).toBe(hours(20));
  });

  it('a full day, 09:00 → 18:00, is 9 h (working-day-lunch AC-05)', () => {
    expect(estimateUntil(at(MON, '09:00'), at(MON, '18:00'), calendar())).toBe(hours(9));
  });

  it.each([
    ['skips the weekend', calendar(), at(FRI, '13:00'), at(NEXT_MON, '13:00'), hours(9)],
    [
      'skips a holiday and a leave day',
      calendar({ holidays: new Set([TUE]), leaveDays: new Set([WED]) }),
      at(MON, '09:00'),
      at(THU, '18:00'),
      hours(18),
    ],
    ['ignores time after working hours', calendar(), at(MON, '10:00'), at(MON, '20:00'), hours(8)],
    ['ignores time before working hours', calendar(), at(MON, '06:00'), at(MON, '10:00'), hours(1)],
    ['is zero when the end is the start', calendar(), at(MON, '10:00'), at(MON, '10:00'), 0],
    ['is zero when the end is before the start', calendar(), at(TUE, '10:00'), at(MON, '10:00'), 0],
    [
      'counts nothing after the employment end',
      calendar({ terms: { ...fullTime, employmentEnd: MON } }),
      at(MON, '09:00'),
      at(WED, '18:00'),
      hours(9),
    ],
    [
      "follows a part-timer's day",
      calendar({ terms: { ...fullTime, contractMinutes: 32 * 60 } }),
      at(MON, '09:00'),
      at(TUE, '17:00'),
      minute('14:48'),
    ],
  ])('%s', (_, cal, start, end, expected) => {
    expect(estimateUntil(start, end, cal)).toBe(expected);
  });

  const calendars: ReadonlyArray<[string, WorkCalendar]> = [
    ['full time', calendar()],
    [
      'part time with a holiday and leave',
      calendar({
        terms: { ...fullTime, contractMinutes: 32 * 60 },
        holidays: new Set([TUE]),
        leaveDays: new Set([THU, NEXT_MON]),
      }),
    ],
    [
      'four days from 08:00',
      calendar({
        terms: { ...fullTime, workingDays: [1, 2, 3, 4] },
        workingDayStartMinute: 480,
      }),
    ],
  ];
  const starts = [
    at(MON, '00:00'),
    at(MON, '10:15'),
    at(WED, '16:45'),
    at(FRI, '18:00'),
    at(SAT, '12:00'),
  ];
  const estimates = [15, 60, hours(7.75), hours(20), hours(41.25)];

  it.each(calendars)('is the inverse of layout over %s', (_, cal) => {
    for (const start of starts) {
      for (const estimate of estimates) {
        const { end } = layout(start, estimate, cal);
        expect(estimateUntil(start, end, cal)).toBe(estimate);
      }
    }
  });

  it('lays an estimate out back to the same end when the end is inside working hours', () => {
    const start = at(MON, '10:00');
    for (const end of [
      at(MON, '11:30'),
      at(TUE, '09:15'),
      at(NEXT_MON, '16:45'),
      at(WED, '18:00'),
    ]) {
      expect(layout(start, estimateUntil(start, end, calendar()), calendar()).end).toEqual(end);
    }
  });
});

describe('snap', () => {
  it.each([
    ['quarter: 10:07 → 10:00', at(MON, '10:07'), 'quarter', at(MON, '10:00')],
    ['quarter: 10:14 → 10:00', at(MON, '10:14'), 'quarter', at(MON, '10:00')],
    ['quarter: 10:15 stays', at(MON, '10:15'), 'quarter', at(MON, '10:15')],
    ['day (hour step): 10:59 → 10:00', at(MON, '10:59'), 'day', at(MON, '10:00')],
    ['day (hour step): 10:00 stays', at(MON, '10:00'), 'day', at(MON, '10:00')],
    ['week (day step): 10:59 → the start of the day', at(MON, '10:59'), 'week', at(MON, '00:00')],
    ['week (day step): 24:00 stays on its date', at(MON, '24:00'), 'week', at(MON, '00:00')],
    ['quarter: 24:00 stays 24:00', at(MON, '24:00'), 'quarter', at(MON, '24:00')],
  ] as const)('%s', (_, instant, scale, expected) => {
    expect(snap(instant, scale)).toEqual(expected);
  });
});
