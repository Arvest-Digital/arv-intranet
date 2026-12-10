import { describe, expect, it } from 'vitest';
import {
  ATLAS,
  COBALT,
  DAY_ATLAS,
  DAY_COBALT,
  effortTimeline,
  TEAM_DELIVERY,
  TIMELINE_DAY,
  timelineBlock,
  timelineByPerson,
  timelineFixture,
} from './test-data';
import {
  AXIS_OPEN_AT,
  blockHours,
  blockLanes,
  dayNav,
  myTimelineHref,
  myTimelineItems,
  outsideParts,
  outsideWindow,
  parseTimelineParams,
  selectionRange,
  TIMELINE_AXIS,
  timelineDay,
  timelineDayName,
  timelineHref,
  timelineLeaveScale,
  timelineScale,
  timeSpanText,
} from './timeline';

describe('parseTimelineParams', () => {
  it('reads the date and the board filters, dropping what cannot be right', () => {
    const search = new URLSearchParams(
      `date=2026-11-24&team=${TEAM_DELIVERY.id}&project=${ATLAS.id}&view=project`,
    );
    expect(parseTimelineParams(search)).toEqual({
      date: '2026-11-24',
      team: TEAM_DELIVERY.id,
      project: ATLAS.id,
    });
    expect(parseTimelineParams(new URLSearchParams('date=2026-02-30&team=x'))).toEqual({
      date: null,
      team: null,
      project: null,
    });
  });
});

describe('timelineHref', () => {
  it('links the timeline page with the date and the filters', () => {
    const params = { date: '2026-11-24', team: TEAM_DELIVERY.id, project: null };
    expect(timelineHref(params)).toBe(
      `/schedule/timeline?date=2026-11-24&team=${TEAM_DELIVERY.id}`,
    );
    expect(timelineHref(params, { date: '2026-11-25', team: null })).toBe(
      '/schedule/timeline?date=2026-11-25',
    );
    expect(timelineHref({ date: null, team: null, project: null })).toBe('/schedule/timeline');
  });
});

describe('myTimelineHref (AC-30)', () => {
  it('links the own timeline on the own schedule page, today staying out of the URL', () => {
    expect(myTimelineHref('2026-11-24')).toBe('/schedule/mine?zoom=timeline&date=2026-11-24');
    expect(myTimelineHref(null)).toBe('/schedule/mine?zoom=timeline');
  });
});

describe('myTimelineItems (AC-30: the day as a vertical list)', () => {
  it('lists blocks, overlaps and free time by start, a block before what starts with it', () => {
    const iryna = timelineFixture().rows[2];
    if (!iryna) throw new Error('fixture');
    expect(
      myTimelineItems(iryna).map((item) =>
        item.kind === 'block'
          ? `block ${item.block.project?.name} ${timeSpanText(item.block.span)}`
          : `${item.kind} ${timeSpanText(item.span)}`,
      ),
    ).toEqual([
      'block Atlas CRM 09:00–13:00',
      'block Cobalt billing 11:00–12:00',
      'overlap 11:00–12:00',
      'free 13:00–17:00',
    ]);
  });

  it('puts the leave first and the work on it after (AC-22)', () => {
    const taras = timelineFixture().rows[1];
    if (!taras) throw new Error('fixture');
    expect(myTimelineItems(taras).map((item) => item.kind === 'block' && item.block.away)).toEqual([
      true,
      false,
    ]);
  });
});

describe('dayNav (AC-21 within the AC-02 limits)', () => {
  it('steps one day earlier or later and back to today', () => {
    expect(dayNav('2026-11-18', '2026-11-24')).toEqual({
      prev: '2026-11-23',
      next: '2026-11-25',
      today: '2026-11-18',
    });
    expect(dayNav('2026-11-18', '2026-11-18').today).toBeNull();
  });

  it('offers no step back past 12 months back', () => {
    // 12 months before Wed 17 Nov 2027 is Tue 17 Nov 2026, in the week of Mon 16 Nov 2026.
    expect(dayNav('2027-11-17', '2026-11-16').prev).toBeNull();
    expect(dayNav('2027-11-17', '2026-11-17').prev).toBe('2026-11-16');
  });

  it('offers no step forward past 52 weeks ahead', () => {
    // From the week of Mon 24 Nov 2025 the last day shown is Sun 29 Nov 2026.
    expect(dayNav('2025-11-24', '2026-11-29').next).toBeNull();
    expect(dayNav('2025-11-24', '2026-11-28').next).toBe('2026-11-29');
  });
});

describe('the timeline axis (AC-21 as amended 2026-12-09, S-3)', () => {
  it('always covers the whole day, 00:00–24:00, with a tick per hour', () => {
    expect(TIMELINE_AXIS).toMatchObject({ startMinute: 0, endMinute: 1440 });
    expect(TIMELINE_AXIS.hours).toHaveLength(24);
    expect(TIMELINE_AXIS.hours[0]).toBe(0);
    expect(TIMELINE_AXIS.hours[8]).toBe(AXIS_OPEN_AT);
    expect(TIMELINE_AXIS.hours[23]).toBe(23 * 60);
  });
});

describe('timelineDay (schedule-effort-allocations D-15, AC-14)', () => {
  it('draws each bar’s part on the day in its project’s row, marking what runs on other days', () => {
    const { date, rows } = effortTimeline();
    const [row] = rows;
    if (!row) throw new Error('fixture');
    const day = timelineDay(row, date);
    expect(
      day.projects.map((r) => ({
        project: r.project.name,
        blocks: r.blocks.map((b) => ({
          id: b.allocationId,
          span: b.span,
          minutes: b.minutes,
          before: b.continuesBefore,
          after: b.continuesAfter,
        })),
      })),
    ).toEqual([
      {
        project: ATLAS.name,
        blocks: [
          {
            id: DAY_ATLAS,
            span: { startMinute: 540, endMinute: 720 },
            minutes: 180,
            before: true,
            after: false,
          },
        ],
      },
      {
        project: COBALT.name,
        blocks: [
          {
            id: DAY_COBALT,
            span: { startMinute: 780, endMinute: 1020 },
            minutes: 240,
            before: false,
            after: true,
          },
        ],
      },
    ]);
    expect(day.leave).toEqual([]);
    expect(day.overlaps).toEqual([]);
  });

  it('fills the working hours with leave, and lists work booked twice across project rows', () => {
    const { date, rows } = timelineByPerson(timelineFixture());
    const [, taras, iryna] = rows;
    if (!taras || !iryna) throw new Error('fixture');
    expect(timelineDay(taras, date).leave.map((b) => [b.span, b.away])).toEqual([
      [{ startMinute: 540, endMinute: 1020 }, true],
    ]);
    expect(
      timelineDay(iryna, date).overlaps.map((o) => [o.startMinute, o.endMinute, o.date]),
    ).toEqual([[660, 720, TIMELINE_DAY]]);
  });
});

describe('timelineScale (ADR-0003: 15 minutes over the one day)', () => {
  const axis = { startMinute: 480, endMinute: 1080 };
  const scale = timelineScale({
    date: TIMELINE_DAY,
    axis,
    track: () => ({ left: 100, width: 1000 }),
  });

  it('asks for the quarter table of the day and maps the pointer to the instant under it', () => {
    expect(scale).toMatchObject({ scale: 'quarter', from: TIMELINE_DAY, weeks: 1 });
    expect(scale.at(100 + 500)).toEqual({ date: TIMELINE_DAY, minute: 780 });
    // Kept inside the day: no auto-scroll.
    expect(scale.at(0)).toEqual({ date: TIMELINE_DAY, minute: 480 });
    expect(scale.at(5000)).toEqual({ date: TIMELINE_DAY, minute: 1080 });
  });

  it('draws a span at its times, a part on another day to the axis edge', () => {
    const on = (date: string, minute: number) => ({ date, minute });
    expect(
      scale.extent({ startsAt: on(TIMELINE_DAY, 540), endsAt: on(TIMELINE_DAY, 720) }),
    ).toEqual({ left: 200, right: 500 });
    expect(
      scale.extent({ startsAt: on('2026-11-23', 540), endsAt: on('2026-11-25', 600) }),
    ).toEqual({ left: 100, right: 1100 });
    expect(timelineScale({ date: TIMELINE_DAY, axis, track: () => null }).at(300)).toBeNull();
  });
});

describe('a person’s bar scales on the timeline (open questions 4 and 5, 2026-12-03)', () => {
  const axis = { startMinute: 480, endMinute: 1080 };
  const track = () => ({ left: 100, width: 1000 });
  const hours = { startMinute: 540, endMinute: 1020 };
  const on = (date: string, minute: number) => ({ date, minute });

  it('draws the part of work from another day from the working hours, where its piece lies', () => {
    const work = timelineScale({ date: TIMELINE_DAY, axis, track, hours });
    // From Monday 09:00 to 12:00 today: today's piece is 09:00–12:00, not 08:00–12:00.
    expect(work.extent({ startsAt: on('2026-11-23', 540), endsAt: on(TIMELINE_DAY, 720) })).toEqual(
      { left: 200, right: 500 },
    );
    // Today 13:00 to Wednesday: to 17:00, the working day's end.
    expect(work.extent({ startsAt: on(TIMELINE_DAY, 780), endsAt: on('2026-11-25', 660) })).toEqual(
      { left: 600, right: 1000 },
    );
    expect(work.stepAt).toBeUndefined();
  });

  it('steps leave a working day past either edge of the day, and draws it over the working hours', () => {
    const leave = timelineLeaveScale({ date: TIMELINE_DAY, axis, track, hours });
    expect(leave.scale).toBe('quarter');
    expect([
      leave.stepAt?.(99),
      leave.stepAt?.(100),
      leave.stepAt?.(1100),
      leave.stepAt?.(1101),
    ]).toEqual([-1, 0, 0, 1]);
    const days = (from: string, to: string) => ({ startsAt: on(from, 0), endsAt: on(to, 1440) });
    expect(leave.extent(days(TIMELINE_DAY, TIMELINE_DAY))).toEqual({ left: 200, right: 1000 });
    // Moved off the day: at the edge it left by.
    expect(leave.extent(days('2026-11-23', '2026-11-23'))).toEqual({ left: 100, right: 100 });
    expect(leave.extent(days('2026-11-25', '2026-11-25'))).toEqual({ left: 1100, right: 1100 });
    expect(
      timelineLeaveScale({ date: TIMELINE_DAY, axis, track: () => null }).stepAt?.(0),
    ).toBeNull();
  });
});

describe('by the clock on the timeline (overtime D-01, BRIEF «Form», AC-11)', () => {
  const hours = { startMinute: 540, endMinute: 1080 };
  it('ticks «Any time» for a selection reaching outside the working window or on a day without one', () => {
    expect(outsideWindow({ startMinute: 600, endMinute: 900 }, hours, false)).toBe(false);
    expect(outsideWindow({ startMinute: 540, endMinute: 1080 }, hours, false)).toBe(false);
    expect(outsideWindow({ startMinute: 1080, endMinute: 1260 }, hours, false)).toBe(true);
    expect(outsideWindow({ startMinute: 480, endMinute: 600 }, hours, false)).toBe(true);
    // A weekend or a public holiday; an incomplete record has no working time to book by.
    expect(outsideWindow({ startMinute: 600, endMinute: 840 }, null, false)).toBe(true);
    expect(outsideWindow({ startMinute: 600, endMinute: 840 }, null, true)).toBe(false);
  });

  it('draws a by-clock span’s start day to 24:00, later days from the working window', () => {
    const axis = { startMinute: 0, endMinute: 1440 };
    const track = () => ({ left: 0, width: 1440 });
    const on = (date: string, minute: number) => ({ date, minute });
    const work = timelineScale({ date: TIMELINE_DAY, axis, track, hours });
    // Pushed to 23:00 (AC-06): 23:00–24:00 today, on tomorrow from 09:00.
    const pushed = { startsAt: on(TIMELINE_DAY, 1380), endsAt: on('2026-11-25', 660) };
    expect(work.extent({ ...pushed, byClock: true })).toEqual({ left: 1380, right: 1440 });
    // Ordinary work stops at the window's end.
    expect(work.extent(pushed)).toEqual({ left: 1380, right: 1080 });
    // From yesterday by the clock: today is the window.
    expect(
      work.extent({
        startsAt: on('2026-11-23', 1380),
        endsAt: on(TIMELINE_DAY, 660),
        byClock: true,
      }),
    ).toEqual({ left: 540, right: 660 });
  });
});

describe('selectionRange (AC-12)', () => {
  const axis = { startMinute: 480, endMinute: 1080 };
  it('snaps both ends to the nearest quarter, either way round, inside the axis', () => {
    expect(selectionRange(axis, 781, 988)).toEqual({ startMinute: 780, endMinute: 990 });
    expect(selectionRange(axis, 990, 780)).toEqual({ startMinute: 780, endMinute: 990 });
    expect(selectionRange(axis, 300, 2000)).toEqual({ startMinute: 480, endMinute: 1080 });
    expect(selectionRange(axis, 781, 785)).toEqual({ startMinute: 780, endMinute: 780 });
  });

  it('gives the block hours exactly', () => {
    expect(blockHours(210)).toBe('3.5');
    expect(blockHours(135)).toBe('2.25');
    expect(blockHours(240)).toBe('4');
  });
});

describe('outsideParts (AC-26)', () => {
  const hours = { startMinute: 540, endMinute: 1020 };

  it('is the part of a marked block outside the working hours', () => {
    const late = timelineBlock(ATLAS, [16, 19], { outsideWorkingHours: true });
    expect(outsideParts(late, hours)).toEqual([{ startMinute: 1020, endMinute: 1140 }]);
    const wide = timelineBlock(ATLAS, [8, 18], { outsideWorkingHours: true });
    expect(outsideParts(wide, hours)).toEqual([
      { startMinute: 480, endMinute: 540 },
      { startMinute: 1020, endMinute: 1080 },
    ]);
  });

  it('is the whole block without working hours, and nothing for an unmarked block', () => {
    const marked = timelineBlock(ATLAS, [10, 12], { outsideWorkingHours: true });
    expect(outsideParts(marked, null)).toEqual([marked.span]);
    expect(outsideParts(timelineBlock(ATLAS, [10, 12]), hours)).toEqual([]);
  });
});

describe('blockLanes', () => {
  it('stacks blocks that share time, and keeps the rest on the first lane', () => {
    const [olena, taras, iryna] = timelineFixture().rows;
    expect(blockLanes(olena?.blocks ?? [])).toEqual([0, 0]);
    expect(blockLanes(taras?.blocks ?? [])).toEqual([0, 1]);
    expect(blockLanes(iryna?.blocks ?? [])).toEqual([0, 1]);
  });
});

describe('text', () => {
  it('names the day and the spans', () => {
    expect(timelineDayName('2026-11-24')).toBe('Tue 24 Nov 2026');
    expect(timeSpanText({ startMinute: 540, endMinute: 780 })).toBe('09:00–13:00');
    // A part-timer's working day may end off the minute (AC-27b): shown exactly.
    expect(timeSpanText({ startMinute: 540, endMinute: 924.5 })).toBe('09:00–15:24:30');
  });
});
