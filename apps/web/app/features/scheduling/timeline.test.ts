import { describe, expect, it } from 'vitest';
import { ATLAS, TEAM_DELIVERY, timelineBlock, timelineFixture } from './test-data';
import {
  blockLanes,
  dayNav,
  myTimelineHref,
  myTimelineItems,
  outsideParts,
  parseTimelineParams,
  timelineAxis,
  timelineDayName,
  timelineHref,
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

describe('timelineAxis (api-sync notes: a rendering rule)', () => {
  it('covers at least 08:00–18:00', () => {
    expect(timelineAxis([])).toMatchObject({ startMinute: 480, endMinute: 1080 });
  });

  it('widens to the whole hours around the earliest start and latest end shown', () => {
    const rows = timelineFixture().rows;
    const axis = timelineAxis(rows);
    expect(axis).toMatchObject({ startMinute: 480, endMinute: 1140 });
    expect(axis.hours).toEqual([480, 540, 600, 660, 720, 780, 840, 900, 960, 1020, 1080]);

    const early = {
      ...(rows[0] as (typeof rows)[number]),
      workingHours: { startMinute: 405, endMinute: 885 },
      blocks: [timelineBlock(ATLAS, [7, 8])],
    };
    expect(timelineAxis([early])).toMatchObject({ startMinute: 360, endMinute: 1080 });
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
