import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import {
  boardByPerson,
  dayViewByPerson,
  dayViewFixture,
  everyStateBoard,
  timelineByPerson,
  timelineFixture,
  W47,
  weeksBoard,
} from '../test-data';
import { ProjectGrid } from './board-by-project';
import { PeopleGrid } from './board-grid';
import { PeopleDayGrid } from './day-grid';
import { matchesSearch, NameSearchProvider } from './name-search';
import { TimelineGrid, TimelineProjectGrid } from './timeline-grid';

afterEach(cleanup);

function renderAt(element: React.ReactNode, search = true) {
  const page = search ? <NameSearchProvider>{element}</NameSearchProvider> : element;
  const Stub = createRoutesStub([{ path: '/schedule', Component: () => page }]);
  render(<Stub initialEntries={['/schedule']} />);
}

/** A row header names `name` (a person's carries their initials before it). */
const shows = (name: string) =>
  screen.queryAllByRole('rowheader').some((cell) => cell.textContent?.includes(name));

const header = (title: 'People' | 'Projects') =>
  screen.getByRole('columnheader', { name: new RegExp(`^${title}`) });

describe('matchesSearch', () => {
  it('finds every word in any case and with or without accents', () => {
    expect(matchesSearch('Olena Kovalenko', 'olena')).toBe(true);
    expect(matchesSearch('Olena Kovalenko', 'kov ole')).toBe(true);
    expect(matchesSearch('Olena Kovalenko', 'olena lys')).toBe(false);
    expect(matchesSearch('Zoë Müller', 'zoe muller')).toBe(true);
    expect(matchesSearch('Анна Коваль', 'анна')).toBe(true);
    expect(matchesSearch('Anyone', '   ')).toBe(true);
  });
});

describe('search in the name column (owner, 2026-12-19, after the first design)', () => {
  it('narrows the weeks board to the people whose name matches, the count with it', async () => {
    renderAt(<PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />);
    const user = userEvent.setup();
    const field = within(header('People')).getByRole('searchbox', { name: 'Search people' });
    expect(field.getAttribute('placeholder')).toBe('Search people…');
    expect(shows('Taras Melnyk')).toBe(true);
    await user.type(field, 'olena');
    expect(shows('Olena Kovalenko')).toBe(true);
    expect(shows('Taras Melnyk')).toBe(false);
    expect(within(header('People')).getByText('1')).toBeTruthy();
  });

  it('keeps the header and its field when nothing matches, with a way back', async () => {
    renderAt(<PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />);
    const user = userEvent.setup();
    const field = screen.getByRole('searchbox', { name: 'Search people' });
    await user.type(field, 'nobody here');
    expect(screen.getByRole('status').textContent).toBe('No people match this search.');
    expect(shows('Olena Kovalenko')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect((field as HTMLInputElement).value).toBe('');
    expect(shows('Olena Kovalenko')).toBe(true);
  });

  it('clears with Escape', async () => {
    renderAt(<PeopleDayGrid data={dayViewByPerson(dayViewFixture())} today={W47} />);
    const user = userEvent.setup();
    const field = screen.getByRole('searchbox', { name: 'Search people' });
    const before = screen.getAllByRole('rowheader').length;
    await user.type(field, 'olena');
    expect(screen.getAllByRole('rowheader').length).toBeLessThan(before);
    await user.keyboard('{Escape}');
    expect((field as HTMLInputElement).value).toBe('');
    expect(screen.getAllByRole('rowheader').length).toBe(before);
  });

  it('narrows the board by project to the projects whose name matches', async () => {
    renderAt(<ProjectGrid board={weeksBoard()} currentMonday={W47} />);
    const user = userEvent.setup();
    const field = within(header('Projects')).getByRole('searchbox', { name: 'Search projects' });
    expect(field.getAttribute('placeholder')).toBe('Search projects…');
    await user.type(field, 'cobalt');
    expect(screen.getAllByRole('rowheader', { name: /^Cobalt/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('rowheader', { name: /^Atlas/ })).toBeNull();
    await user.clear(field);
    await user.type(field, 'zzz');
    expect(screen.getByRole('status').textContent).toBe('No projects match this search.');
  });

  it('narrows the day timeline, by people and by project', async () => {
    renderAt(<TimelineGrid data={timelineByPerson(timelineFixture())} />);
    const user = userEvent.setup();
    await user.type(screen.getByRole('searchbox', { name: 'Search people' }), 'sofia');
    expect(screen.getByRole('rowheader', { name: /^Sofia Lys(?! ·)/ })).toBeTruthy();
    expect(screen.queryByRole('rowheader', { name: /^Olena Kovalenko(?! ·)/ })).toBeNull();
    expect(header('People').textContent).toMatch(/^People1/);
    cleanup();
    renderAt(<TimelineProjectGrid data={timelineByPerson(timelineFixture())} />);
    await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'atlas');
    expect(screen.queryByRole('rowheader', { name: /^Cobalt/ })).toBeNull();
    expect(screen.getAllByRole('rowheader', { name: /^Atlas CRM/ }).length).toBeGreaterThan(0);
  });

  it('has no field where the page gives no search (the own schedule)', () => {
    renderAt(<TimelineGrid data={timelineByPerson(timelineFixture())} />, false);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});
