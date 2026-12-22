import { describe, expect, it } from 'vitest';
import {
  boardHref,
  cellView,
  dayLanes,
  dayWindowLabel,
  groupByProject,
  groupByTeam,
  isoWeek,
  lastWorkDay,
  leavePlace,
  overflowShare,
  parseBoardParams,
  placeDays,
  projectWeekTotals,
  todayIn,
  windowDays,
  windowLabel,
  windowNav,
  workPlace,
} from './board';
import {
  ATLAS,
  allocation,
  board,
  boardByPerson,
  COBALT,
  cell,
  everyStateBoard,
  row,
  SICK,
  W47,
  W48,
  weeksBoard,
} from './test-data';

describe('bars on the weeks board (schedule-effort-allocations D-15, AC-08)', () => {
  const days = windowDays([W47, W48]);
  const olena = weeksBoard().rows[0];
  const [atlas] = olena?.projects[0]?.allocations ?? [];
  const [cobalt] = olena?.projects[1]?.allocations ?? [];
  const [leave] = olena?.leave ?? [];

  it('counts seven days per week column', () => {
    expect(days).toHaveLength(14);
    expect([days[0], days[6], days[7], days[13]]).toEqual([W47, '2026-11-22', W48, '2026-11-29']);
  });

  it('places a bar from its start day to its last working day, clipped to the window', () => {
    if (!atlas || !leave) throw new Error('fixture');
    // Wed 18 – Tue 24: day 2, seven days.
    expect(workPlace(days, atlas)).toEqual({ start: 2, span: 7 });
    expect(leavePlace(days, leave)).toEqual({ start: 11, span: 1 });
    expect(placeDays(days, '2026-11-01', '2026-11-17')).toEqual({ start: 0, span: 2 });
    expect(placeDays(days, '2026-11-28', '2026-12-31')).toEqual({ start: 12, span: 2 });
    expect(placeDays(days, '2026-12-01', '2026-12-31')).toBeNull();
  });

  it('puts an end at midnight on the day before', () => {
    expect(
      lastWorkDay({
        startsAt: { date: '2026-11-18', minute: 540 },
        endsAt: { date: '2026-11-20', minute: 0 },
      }),
    ).toBe('2026-11-19');
  });

  it('marks the part from the first piece past a limit to the bar’s end (AC-08)', () => {
    if (!atlas || !cobalt) throw new Error('fixture');
    expect(overflowShare(days, cobalt)).toEqual({ left: 0.5 });
    expect(overflowShare(days, atlas)).toBeNull();
    const hidden = weeksBoard({ attention: false }).rows[0]?.projects[1]?.allocations[0];
    if (!hidden) throw new Error('fixture');
    expect(overflowShare(days, hidden)).toBeNull();
  });

  it('stacks bars that share a day in lanes', () => {
    const lanes = dayLanes([
      { item: 'a', place: { start: 0, span: 3 } },
      { item: 'b', place: { start: 2, span: 2 } },
      { item: 'c', place: { start: 3, span: 1 } },
    ]);
    expect(lanes.map((lane) => lane.map((p) => p.item))).toEqual([['a', 'c'], ['b']]);
  });
});

const params = (query: string) => parseBoardParams(new URLSearchParams(query));

describe('board params', () => {
  it('reads the window, filters and view from the URL', () => {
    expect(
      params(
        'zoom=week&from=2026-11-18&weeks=4&team=01933b8e-0000-7000-8000-000000000101&project=01933b8e-0000-7000-8000-000000000501&view=project',
      ),
    ).toEqual({
      from: '2026-11-16',
      weeks: 4,
      team: '01933b8e-0000-7000-8000-000000000101',
      project: '01933b8e-0000-7000-8000-000000000501',
      view: 'project',
      zoom: 'week',
      free: null,
    });
  });

  it('drops values that cannot be right and falls back to the default window', () => {
    expect(params('zoom=week&from=2026-02-30&weeks=13&team=nope&view=grid')).toEqual({
      from: null,
      weeks: 12,
      team: null,
      project: null,
      view: 'people',
      zoom: 'week',
      free: null,
    });
  });

  it('keeps defaults out of the URL, and the weekly view’s zoom in it', () => {
    const p = params('zoom=week');
    expect(boardHref(p)).toBe('?zoom=week');
    expect(boardHref(p, { weeks: 1, view: 'project' })).toBe('?zoom=week&weeks=1&view=project');
    expect(
      boardHref(params('zoom=week&weeks=4&team=01933b8e-0000-7000-8000-000000000101'), {
        team: null,
      }),
    ).toBe('?zoom=week&weeks=4');
  });
});

describe('day zoom params (schedule-daily-view ADR-0001)', () => {
  it('opens on days for one week without a zoom, and keeps both out of the URL (AC-02, S-1)', () => {
    expect(params('')).toEqual({
      from: null,
      weeks: 1,
      team: null,
      project: null,
      view: 'people',
      zoom: 'day',
      free: null,
    });
    expect(boardHref(params(''))).toBe('?');
    // An unknown zoom is the default one, days.
    expect(params('zoom=hours')).toMatchObject({ zoom: 'day', weeks: 1 });
    // The old day link still opens days.
    const p = params('zoom=day&from=2026-11-18');
    expect(p).toMatchObject({ zoom: 'day', from: W47, weeks: 1 });
    expect(boardHref(p)).toBe(`?from=${W47}`);
    expect(boardHref(p, { weeks: 4 })).toBe(`?from=${W47}&weeks=4`);
  });

  it('writes zoom=week for the weekly view, its 12 weeks left out (S-1)', () => {
    const p = params(`from=${W47}&weeks=2`);
    expect(boardHref(p, { zoom: 'week', weeks: 12 })).toBe(`?zoom=week&from=${W47}`);
    expect(params(`zoom=week&from=${W47}`)).toMatchObject({ zoom: 'week', weeks: 12 });
  });

  it('keeps a whole number of weeks outside 1–4 for the api to refuse (AC-03)', () => {
    expect(params('weeks=6').weeks).toBe(6);
    expect(params('weeks=0').weeks).toBe(0);
    expect(params('weeks=two').weeks).toBe(1);
    expect(params('weeks=').weeks).toBe(1);
  });

  it('labels the day window by ISO weeks and dates', () => {
    expect(dayWindowLabel([W47, W48])).toBe('W47–W48 · 16–29 Nov 2026');
    expect(dayWindowLabel([W48])).toBe('W48 · 23–29 Nov 2026');
    expect(dayWindowLabel(['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'])).toBe(
      'W49–W52 · 30 Nov – 27 Dec 2026',
    );
    expect(dayWindowLabel(['2026-12-28', '2027-01-04'])).toBe('W53–W1 · 28 Dec – 10 Jan 2027');
  });
});

describe('week window', () => {
  it('numbers ISO weeks and labels the window', () => {
    expect(isoWeek(W47)).toBe(47);
    expect(isoWeek('2027-01-04')).toBe(1);
    expect(windowLabel([W47, W48])).toBe('W47 2026 – W48 2026');
    expect(windowLabel([W47])).toBe('W47 · 16–22 Nov 2026');
  });

  it('moves a week at a time, inside 12 months back and 52 weeks ahead (AC-01)', () => {
    const today = '2026-11-19';
    expect(windowNav(today, W47, 12)).toEqual({ prev: '2026-11-09', next: W48, today: null });
    // 12 months back from Thursday 19 Nov 2026 is Wednesday 19 Nov 2025: its week starts 17 Nov.
    expect(windowNav(today, '2025-11-17', 12).prev).toBeNull();
    // The last 12-week window starts 52 − 12 + 1 weeks after the current week.
    expect(windowNav(today, '2027-08-30', 12).next).toBeNull();
    expect(windowNav(today, '2027-08-23', 12).next).toBe('2027-08-30');
    expect(windowNav(today, W48, 12).today).toBe(W47);
  });
});

describe('cell view', () => {
  it('gives every state a text label and «allocated/capacity» (AC-01, AC-06, QS-7)', () => {
    const views = [
      cellView(cell(W47, 'free', 0, 40)),
      cellView(cell(W47, 'partly-booked', 24, 40)),
      cellView(cell(W47, 'partly-booked', 40, 40)),
      cellView(cell(W47, 'overbooked', 48, 40)),
      cellView(cell(W47, 'non-working', 0, 0)),
      cellView(cell(W47, 'incomplete-record', 0, null)),
      cellView(cell(W47, 'needs-attention', 16, 0)),
    ];
    expect(views.map((v) => [v.label, v.figure, v.note])).toEqual([
      ['Free', '0/40', null],
      ['Partly booked', '24/40', null],
      ['Fully booked', '40/40', null],
      // No day named: the note never reads allocated − capacity (working-day-lunch C2).
      ['Overtime', '48/40', null],
      ['Non-working', '—', null],
      ['Incomplete record', '?', 'Capacity unknown'],
      ['Needs attention', '16/0', 'Past end date'],
    ]);
  });

  it('shows «away» with the leave days next to the hours (AC-01)', () => {
    const view = cellView(cell(W47, 'partly-booked', 16, 40, 2));
    expect(view.away).toBe('Away · 2d');
    expect(view.description).toBe('Partly booked · 16h of 40h · away 2 days');
  });

  it('names the overbooked days of a week within its own capacity, never «+0h» or negative hours (AC-06)', () => {
    const over = (allocated: number, days: ReadonlyArray<string>) =>
      cellView({ ...cell(W47, 'overbooked', allocated, 40), overbookedDays: days });
    // 40/40 with a 16 h Wednesday; 28/40 with an overbooked Friday; three days over.
    const wed = over(40, ['2026-11-18']);
    const fri = over(28, ['2026-11-20']);
    const two = over(40, ['2026-11-18', '2026-11-20']);
    const three = over(36, ['2026-11-16', '2026-11-18', '2026-11-20']);
    expect([wed, fri, two, three].map((v) => [v.label, v.figure, v.note])).toEqual([
      ['Overtime', '40/40', 'Over on Wed'],
      ['Overtime', '28/40', 'Over on Fri'],
      ['Overtime', '40/40', 'Over on Wed, Fri'],
      ['Overtime', '36/40', 'Over on 3 days'],
    ]);
    expect(wed.description).toBe('Overtime · 40h of 40h · Over on Wed');
    expect(fri.description).toBe('Overtime · 28h of 40h · Over on Fri');
    // Above capacity, the note still names the days (working-day-lunch C2: allocated − capacity
    // is not the hours over the threshold).
    expect(over(48, ['2026-11-18']).note).toBe('Over on Wed');
  });

  it('reads a full week of five 9h days as fully booked, not overbooked (working-day-lunch C2)', () => {
    // The api judges a week against capacity + the reserve hour per working day: 45/40 is not over.
    const view = cellView(cell(W47, 'partly-booked', 45, 40));
    expect([view.label, view.figure, view.note, view.fill]).toEqual([
      'Fully booked',
      '45/40',
      null,
      100,
    ]);
  });

  it('names each overbooked day with its hours over, as design V3 «Wed +8h» (T34)', () => {
    const dayOver = (date: string, overHours: number) => ({
      date,
      capacityMinutes: 480,
      allocatedMinutes: 480 + overHours * 60,
      overMinutes: overHours * 60,
    });
    const over = (allocated: number, days: ReadonlyArray<ReturnType<typeof dayOver>>) =>
      cellView({
        ...cell(W47, 'overbooked', allocated, 40),
        overbookedDays: days.map((d) => d.date),
        daysOver: days,
      });
    const wed = over(40, [dayOver('2026-11-18', 8)]);
    expect(wed.note).toBe('Wed +8h');
    expect(wed.description).toBe('Overtime · 40h of 40h · Wed +8h');
    expect(over(40, [dayOver('2026-11-18', 8), dayOver('2026-11-20', 2.5)]).note).toBe(
      'Wed +8h, Fri +2.5h',
    );
    expect(
      over(36, [dayOver('2026-11-16', 1), dayOver('2026-11-18', 1), dayOver('2026-11-20', 1)]).note,
    ).toBe('Over on 3 days');
    // A week above its total reads its days' hours over their windows, not allocated − capacity
    // (working-day-lunch C2): a 46/40 week with a 10h Wednesday is «Wed +1h», never «+6h over».
    expect(over(46, [dayOver('2026-11-18', 1)]).note).toBe('Wed +1h');
    // A sliver over rounds up, never «+0h»; an exact tenth stays as it is.
    expect(over(40, [dayOver('2026-11-18', 2 / 60)]).note).toBe('Wed +0.1h');
    expect(over(40, [dayOver('2026-11-18', 0.5)]).note).toBe('Wed +0.5h');
  });

  it('shows hours to one decimal from exact minutes', () => {
    expect(cellView({ ...cell(W47, 'partly-booked', 0, 40), allocatedMinutes: 450 }).figure).toBe(
      '7.5/40',
    );
  });
});

describe('group by team', () => {
  it('groups by team, «No team» last, with weekly totals and overbooked counts', () => {
    const groups = groupByTeam(everyStateBoard());
    expect(groups.map((g) => [g.name, g.rows.length])).toEqual([
      ['Delivery', 3],
      ['No team', 1],
    ]);
    expect(groups[0]?.totals.map((t) => [t.figure, t.over])).toEqual([
      ['64/80', 1],
      ['80/120', 0],
    ]);
  });
});

describe('group by project (AC-02b; schedule-effort-allocations T19)', () => {
  it('groups the person rows by project with each person’s bars on it, and totals each week', () => {
    const b = boardByPerson(everyStateBoard());
    const groups = groupByProject(b.rows);
    const atlas = groups.find((g) => g.key === ATLAS.id);
    if (!atlas) throw new Error('no Atlas group');
    expect(projectWeekTotals(atlas, b.weeks)).toEqual(['40h', '48h']);
    expect(atlas.rows.map((r) => r.row.employee.fullName)).toEqual([
      'Andrii Shevchenko',
      'Olena Kovalenko',
      'Taras Melnyk',
    ]);
    const taras = atlas.rows.find((r) => r.row.employee.fullName === 'Taras Melnyk');
    expect(taras?.bars.map((bar) => bar.project.id)).toEqual([ATLAS.id]);
    expect(taras?.leave).toEqual([]);
  });

  it('puts all leave the viewer may not name into one «Away» group, after the projects (AC-21, AC-29)', () => {
    const b = boardByPerson(
      board([
        row(
          1,
          'Olena Kovalenko',
          [cell(W47, 'partly-booked', 8, 40, 1), cell(W48, 'free', 0, 40)],
          [allocation(null, [[W47, 8]], true)],
        ),
        row(
          2,
          'Taras Melnyk',
          [cell(W47, 'partly-booked', 40, 40, 3), cell(W48, 'free', 0, 40)],
          [allocation(COBALT, [[W47, 16]]), allocation(null, [[W47, 24]], true)],
        ),
      ]),
    );
    const groups = groupByProject(b.rows);
    expect(groups.map((g) => g.name)).toEqual(['Cobalt billing', 'Away']);
    const away = groups[1];
    if (!away) throw new Error('no Away group');
    expect(away.type).toBeNull();
    expect(away.leave).toBe(true);
    expect(away.rows.map((r) => [r.bars.length, r.leave.length])).toEqual([
      [0, 1],
      [0, 1],
    ]);
    // Leave is not work: the group shows days away, not hours.
    expect(projectWeekTotals(away, b.weeks)).toEqual(['4d away', '']);
  });

  it('names leave projects for viewers who may see the leave type', () => {
    const b = boardByPerson(
      board([
        row(
          1,
          'Olena Kovalenko',
          [cell(W47, 'partly-booked', 8, 40, 1), cell(W48, 'free', 0, 40)],
          [allocation(SICK, [[W47, 8]], true), allocation(ATLAS, [[W48, 8]])],
        ),
      ]),
    );
    expect(groupByProject(b.rows).map((g) => [g.name, g.leave])).toEqual([
      ['Atlas CRM', false],
      ['Sick leave', true],
    ]);
  });
});

describe('group by project with members (own-schedule-editing T12, AC-15)', () => {
  const OLENA = '01933b8e-0000-7000-8000-000000000301';
  const TARAS = '01933b8e-0000-7000-8000-000000000302';
  const NOT_ON_BOARD = '01933b8e-0000-7000-8000-000000000399';
  const free = [cell(W47, 'free', 0, 40), cell(W48, 'free', 0, 40)];
  const quiet = () =>
    boardByPerson(board([row(1, 'Olena Kovalenko', free), row(2, 'Taras Melnyk', free)]));
  const project = (
    p: { id: string; name: string; type: 'client' | 'leave' },
    memberIds: string[],
    closeDate: string | null = null,
  ) => ({ ...p, closeDate, memberIds });
  const shape = (groups: ReturnType<typeof groupByProject>) =>
    groups.map((g) => [g.name, g.rows.map((r) => [r.row.employee.fullName, r.bars.length])]);

  it('lists open projects with their members on empty rows when nothing is allocated', () => {
    const b = quiet();
    const groups = groupByProject(b.rows, {
      from: b.from,
      projects: [project(ATLAS, [TARAS, OLENA]), project(COBALT, [])],
    });
    // Cobalt has no member and no work: no group.
    expect(shape(groups)).toEqual([
      [
        'Atlas CRM',
        [
          ['Olena Kovalenko', 0],
          ['Taras Melnyk', 0],
        ],
      ],
    ]);
    expect(projectWeekTotals(groups[0] as never, b.weeks)).toEqual(['', '']);
  });

  it('draws a member only when they are a row of the board', () => {
    const b = quiet();
    const groups = groupByProject(b.rows, {
      from: b.from,
      projects: [project(ATLAS, [NOT_ON_BOARD]), project(COBALT, [NOT_ON_BOARD, TARAS])],
    });
    expect(shape(groups)).toEqual([['Cobalt billing', [['Taras Melnyk', 0]]]]);
  });

  it('keeps non-members with work, adds members without, and leaves totals as they were', () => {
    const b = boardByPerson(
      board([
        row(1, 'Olena Kovalenko', free, [allocation(ATLAS, [[W47, 8]])]),
        row(2, 'Taras Melnyk', free),
      ]),
    );
    const groups = groupByProject(b.rows, { from: b.from, projects: [project(ATLAS, [TARAS])] });
    expect(shape(groups)).toEqual([
      [
        'Atlas CRM',
        [
          ['Olena Kovalenko', 1],
          ['Taras Melnyk', 0],
        ],
      ],
    ]);
    expect(projectWeekTotals(groups[0] as never, b.weeks)).toEqual(['8h', '']);
  });

  it('leaves out projects closed before the window, leave projects and, under a project filter, the others', () => {
    const b = quiet();
    const projects = [
      project(ATLAS, [OLENA], '2026-11-15'),
      project(COBALT, [OLENA]),
      project(SICK, [TARAS]),
    ];
    expect(shape(groupByProject(b.rows, { from: b.from, projects }))).toEqual([
      ['Cobalt billing', [['Olena Kovalenko', 0]]],
    ]);
    // Closing inside the window still counts as open in it.
    const closingLater = [project(ATLAS, [OLENA], W48), project(COBALT, [TARAS])];
    expect(
      shape(groupByProject(b.rows, { from: b.from, projects: closingLater, project: ATLAS.id })),
    ).toEqual([['Atlas CRM', [['Olena Kovalenko', 0]]]]);
  });

  it('has no group when there are neither members nor allocations', () => {
    const b = quiet();
    expect(groupByProject(b.rows, { from: b.from, projects: [project(ATLAS, [])] })).toEqual([]);
    expect(groupByProject(b.rows)).toEqual([]);
  });
});

describe('today in the company zone', () => {
  it('is the date in that zone, not in UTC, around midnight', () => {
    // 23:30 UTC on 21 Dec is 01:30 on 22 Dec in Kyiv (UTC+2 in winter).
    expect(todayIn('Europe/Kyiv', new Date('2026-12-21T23:30:00Z'))).toBe('2026-12-22');
    expect(todayIn('UTC', new Date('2026-12-21T23:30:00Z'))).toBe('2026-12-21');
    // Summer time, UTC+3: 21:30 UTC is already the next day.
    expect(todayIn('Europe/Kyiv', new Date('2026-06-30T21:30:00Z'))).toBe('2026-07-01');
  });
});
