import { cleanup, render, screen, within } from '@testing-library/react';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import {
  segmentedChosenClass,
  segmentedItemClass,
  segmentedTrackClass,
} from '~/shared/ui/segmented-filter';
import { Segmented } from './board-toolbar';

afterEach(cleanup);

const classes = (s: string) => s.split(/\s+/).filter(Boolean);

describe('Segmented, a segmented control of links (T35 follow-up)', () => {
  it('looks like the shared segmented filter: unpressed foreground/65, the current one a tab', () => {
    const Stub = createRoutesStub([
      {
        path: '/schedule',
        Component: () => (
          <Segmented
            label="Zoom level"
            options={[
              { key: 'week', label: 'Weeks', href: '/schedule?zoom=week', active: false },
              { key: 'day', label: 'Days', href: '/schedule', active: true },
            ]}
          />
        ),
      },
    ]);
    render(<Stub initialEntries={['/schedule']} />);

    const nav = screen.getByRole('navigation', { name: 'Zoom level' });
    expect(classes(nav.className)).toEqual(expect.arrayContaining(classes(segmentedTrackClass)));

    // Still links, the current one marked with aria-current.
    const weeks = within(nav).getByRole('link', { name: 'Weeks' });
    const days = within(nav).getByRole('link', { name: 'Days' });
    expect(weeks.getAttribute('aria-current')).toBeNull();
    expect(days.getAttribute('aria-current')).toBe('true');

    expect(classes(weeks.className)).toEqual(expect.arrayContaining(classes(segmentedItemClass)));
    expect(weeks.className).toMatch(/\btext-foreground\/65\b/);
    expect(weeks.className).not.toMatch(/\bshadow-sm\b/);
    expect(weeks.className).not.toMatch(/text-muted-foreground|bg-secondary/);

    expect(classes(days.className)).toEqual(expect.arrayContaining(classes(segmentedChosenClass)));
    expect(days.className).toMatch(/\bbg-background\b/);
    expect(days.className).toMatch(/\bdark:border-input\b/);
  });
});
