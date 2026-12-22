import type { MyTimelineByPerson } from '@arv/contracts/scheduling';
import { cleanup, render, screen, within } from '@testing-library/react';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import {
  dayCell,
  myTimelineByPerson,
  READ_ONLY,
  TIMELINE_HOLIDAY,
  timelineRow,
} from '../test-data';
import { MyTimelineList } from './my-timeline-list';

afterEach(cleanup);

function renderAt(element: React.ReactNode) {
  const Stub = createRoutesStub([{ path: '/schedule/mine', Component: () => element }]);
  render(<Stub initialEntries={['/schedule/mine']} />);
}

const list = () => screen.getByRole('list', { name: 'Tue 24 Nov 2026, by project' });
const group = (name: string) =>
  within(list()).getByRole('list', { name: `${name}, by time of day` });
const item = (name: RegExp) => within(list()).getByRole('listitem', { name });

/** Every mark carries its text label and a lucide icon, never colour alone (sad §8). */
function expectMark(element: HTMLElement, mark: string, label: string) {
  const found = element.querySelector(`[data-mark="${mark}"]`);
  expect(found, `${mark} in ${element.getAttribute('aria-label')}`).not.toBeNull();
  expect(found?.textContent).toContain(label);
  expect(found?.querySelector('svg.lucide')).not.toBeNull();
}

/** Olena's day with two titled bars of one project and one of another (AC-15, AC-16). */
function titledDay(): MyTimelineByPerson {
  const base = myTimelineByPerson('iryna');
  const [atlas, cobalt] = base.row.projects;
  if (!atlas || !cobalt) throw new Error('fixture rows missing');
  const piece = (startHour: number, endHour: number) => ({
    date: base.date,
    startMinute: startHour * 60,
    endMinute: endHour * 60,
    needsAttention: false,
  });
  const atlasBar = atlas.allocations[0];
  const cobaltBar = cobalt.allocations[0];
  return {
    ...base,
    row: {
      ...base.row,
      projects: [
        {
          project: atlas.project,
          allocations: [
            { ...atlasBar, title: 'Discovery', pieces: [piece(9, 11)] },
            {
              ...atlasBar,
              id: '01933b8e-0000-7000-8000-000000009998',
              title: 'Sprint review',
              pieces: [piece(14, 15)],
            },
          ],
        },
        {
          project: cobalt.project,
          allocations: [{ ...cobaltBar, title: 'Invoice export', pieces: [piece(11, 13)] }],
        },
      ],
    },
  };
}

describe('own timeline as a vertical list, phone (AC-30)', () => {
  it('shows the working hours, the day figure, each project row and the free time', () => {
    renderAt(<MyTimelineList data={myTimelineByPerson()} />);
    const day = screen.getByRole('region', { name: 'My day' });
    expectMark(day, 'working-hours', 'Working hours');
    expect(day.querySelector('[data-mark="working-hours"]')?.textContent).toContain('09:00–17:00');
    expect(day.textContent).toContain('5/8');

    const atlas = item(/^09:00–13:00: Atlas CRM/);
    expect(atlas.textContent).toContain('4h');
    expect(
      within(group('Cobalt billing')).getAllByRole('listitem')[0]?.getAttribute('aria-label'),
    ).toBe('11:00–12:00: Cobalt billing, 1h');
    const free = screen.getByRole('list', { name: 'Free time' });
    const freeItem = within(free).getByRole('listitem', { name: '13:00–17:00: Free' });
    expectMark(freeItem, 'free', 'Free');
  });

  it('keeps the project grouping: each project its own row, its pieces by time with titles (AC-15, AC-16)', () => {
    renderAt(<MyTimelineList data={titledDay()} />);
    const rows = within(list())
      .getAllByRole('listitem')
      .filter((li) => li.parentElement === list())
      .map((li) => li.getAttribute('aria-label'));
    expect(rows).toEqual(['Atlas CRM', 'Cobalt billing']);
    expect(
      within(group('Atlas CRM'))
        .getAllByRole('listitem')
        .map((li) => li.getAttribute('aria-label')),
    ).toEqual(['09:00–11:00: Discovery, 2h', '14:00–15:00: Sprint review, 1h']);
    expect(
      within(group('Cobalt billing'))
        .getAllByRole('listitem')
        .map((li) => li.getAttribute('aria-label')),
    ).toEqual(['11:00–13:00: Invoice export, 2h']);
    // The project row's header totals its hours that day.
    const atlasRow = within(list()).getByRole('listitem', { name: 'Atlas CRM' });
    expect(atlasRow.textContent).toContain('3h');
  });

  it('names the own leave by its type on the leave row and marks the work on it overbooked (AC-22, AC-30)', () => {
    renderAt(<MyTimelineList data={myTimelineByPerson('taras')} />);
    const leave = within(group('Leave')).getByRole('listitem', {
      name: /^09:00–17:00: Sick leave/,
    });
    expectMark(leave, 'away', 'Away');
    expect(leave.textContent).toContain('Sick leave');
    const work = item(/^10:00–12:00: Cobalt billing/);
    expect(work.getAttribute('aria-label')).toContain('overtime');
    expectMark(work, 'overbooked', 'Overtime');
    const day = screen.getByRole('region', { name: 'My day' });
    expect(day.textContent).toContain('Overtime');
  });

  it('marks work outside the working hours (AC-26)', () => {
    renderAt(<MyTimelineList data={myTimelineByPerson('sofia')} />);
    expectMark(item(/^17:00–19:00: Atlas CRM/), 'outside-working-hours', 'Outside working hours');
  });

  it('says so on a public holiday with nothing booked', () => {
    const {
      blocks: _blocks,
      overlaps: _overlaps,
      ...row
    } = timelineRow(1, 'Olena Kovalenko', dayCell(TIMELINE_HOLIDAY, 'non-working', 0, 0), null, []);
    renderAt(
      <MyTimelineList
        data={{
          date: TIMELINE_HOLIDAY,
          row: { ...row, dayWork: [], projects: [], leave: [] },
          ...READ_ONLY,
        }}
      />,
    );
    const day = screen.getByRole('region', { name: 'My day' });
    expectMark(day, 'non-working', 'Non-working all day');
    expect(screen.getByRole('status').textContent).toBe('No allocations on this day.');
  });

  it('is read only: nothing to press, follow or fill in', () => {
    renderAt(<MyTimelineList data={myTimelineByPerson('taras')} />);
    const day = screen.getByRole('region', { name: 'My day' });
    expect(within(day).queryAllByRole('button')).toEqual([]);
    expect(within(day).queryAllByRole('link')).toEqual([]);
    expect(within(day).queryAllByRole('textbox')).toEqual([]);
    screen.getByText('Your schedule is read-only. Ask a planner to change an allocation.');
  });
});
