import { cleanup, render, screen, within } from '@testing-library/react';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { dayCell, myTimelineFixture, TIMELINE_HOLIDAY, timelineRow } from '../test-data';
import { MyTimelineList } from './my-timeline-list';

afterEach(cleanup);

function renderAt(element: React.ReactNode) {
  const Stub = createRoutesStub([{ path: '/schedule/mine', Component: () => element }]);
  render(<Stub initialEntries={['/schedule/mine']} />);
}

const list = () => screen.getByRole('list', { name: 'Tue 24 Nov 2026, by time of day' });
const item = (name: RegExp) => within(list()).getByRole('listitem', { name });

/** Every mark carries its text label and a lucide icon, never colour alone (sad §8). */
function expectMark(element: HTMLElement, mark: string, label: string) {
  const found = element.querySelector(`[data-mark="${mark}"]`);
  expect(found, `${mark} in ${element.getAttribute('aria-label')}`).not.toBeNull();
  expect(found?.textContent).toContain(label);
  expect(found?.querySelector('svg.lucide')).not.toBeNull();
}

describe('own timeline as a vertical list, phone (AC-30)', () => {
  it('shows the working hours, the day figure and each block at its time, top to bottom', () => {
    renderAt(<MyTimelineList data={myTimelineFixture()} />);
    const day = screen.getByRole('region', { name: 'My day' });
    expectMark(day, 'working-hours', 'Working hours');
    expect(day.querySelector('[data-mark="working-hours"]')?.textContent).toContain('09:00–17:00');
    expect(day.textContent).toContain('5/8');

    const items = within(list()).getAllByRole('listitem');
    expect(items.map((li) => li.getAttribute('aria-label'))).toEqual([
      '09:00–13:00: Atlas CRM, 4h, booked twice',
      '11:00–12:00: Cobalt billing, 1h, booked twice',
      '11:00–12:00: Booked twice, Atlas CRM and Cobalt billing',
      '13:00–17:00: Free',
    ]);
    const atlas = item(/^09:00–13:00: Atlas CRM/);
    expect(atlas.textContent).toContain('Atlas CRM');
    expect(atlas.textContent).toContain('4h');
    expectMark(atlas, 'booked-twice', 'Booked twice');
    expectMark(item(/^11:00–12:00: Booked twice/), 'booked-twice', 'Booked twice');
    expectMark(item(/: Free$/), 'free', 'Free');
  });

  it('names the own leave by its type and marks the work on it overbooked (AC-22, AC-30)', () => {
    renderAt(<MyTimelineList data={myTimelineFixture('taras')} />);
    const leave = item(/^09:00–17:00: Sick leave/);
    expectMark(leave, 'away', 'Away');
    expect(leave.textContent).toContain('Sick leave');
    const work = item(/^10:00–12:00: Cobalt billing/);
    expect(work.getAttribute('aria-label')).toContain('overbooked');
    expectMark(work, 'overbooked', 'Overbooked');
    const day = screen.getByRole('region', { name: 'My day' });
    expect(day.textContent).toContain('Overbooked');
  });

  it('marks work outside the working hours (AC-26)', () => {
    renderAt(<MyTimelineList data={myTimelineFixture('sofia')} />);
    expectMark(item(/^17:00–19:00: Atlas CRM/), 'outside-working-hours', 'Outside working hours');
  });

  it('says so on a public holiday with nothing booked', () => {
    renderAt(
      <MyTimelineList
        data={{
          date: TIMELINE_HOLIDAY,
          row: timelineRow(
            1,
            'Olena Kovalenko',
            dayCell(TIMELINE_HOLIDAY, 'non-working', 0, 0),
            null,
            [],
          ),
        }}
      />,
    );
    const day = screen.getByRole('region', { name: 'My day' });
    expectMark(day, 'non-working', 'Non-working all day');
    expect(screen.getByRole('status').textContent).toBe('No allocations on this day.');
  });

  it('is read only: nothing to press, follow or fill in', () => {
    renderAt(<MyTimelineList data={myTimelineFixture('taras')} />);
    const day = screen.getByRole('region', { name: 'My day' });
    expect(within(day).queryAllByRole('button')).toEqual([]);
    expect(within(day).queryAllByRole('link')).toEqual([]);
    expect(within(day).queryAllByRole('textbox')).toEqual([]);
    screen.getByText('Your schedule is read-only. Ask a planner to change an allocation.');
  });
});
