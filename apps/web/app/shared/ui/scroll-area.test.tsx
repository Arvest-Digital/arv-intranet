import { cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ScrollArea } from './scroll-area';

afterEach(cleanup);

describe('ScrollArea (owner, 2026-12-19)', () => {
  it('scrolls its children in a viewport that takes the region’s label, focus and size', () => {
    const viewport = createRef<HTMLDivElement>();
    render(
      <ScrollArea
        orientation="both"
        viewportRef={viewport}
        viewportClassName="max-h-60"
        viewportProps={{ render: <section />, 'aria-label': 'My weeks', tabIndex: 0 }}
      >
        <table aria-label="Weeks" />
      </ScrollArea>,
    );
    const region = screen.getByRole('region', { name: 'My weeks' });
    expect(region).toBe(viewport.current);
    expect(region.tagName).toBe('SECTION');
    expect(region.getAttribute('tabindex')).toBe('0');
    expect(region.className).toContain('max-h-60');
    // The children sit straight in the viewport: code that scrolls a table reaches it as the
    // table's parent (the day timeline opening at 08:00).
    expect(screen.getByRole('table', { name: 'Weeks' }).parentElement).toBe(region);
  });

  it('keeps a region out of the tab order when what is inside takes the focus', () => {
    render(
      <ScrollArea viewportProps={{ 'aria-label': 'My timeline', role: 'region', tabIndex: -1 }}>
        <button type="button">Atlas CRM</button>
      </ScrollArea>,
    );
    expect(screen.getByRole('region', { name: 'My timeline' }).getAttribute('tabindex')).toBe('-1');
  });
});
