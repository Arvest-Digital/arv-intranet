import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Toaster, toast } from './toast';

afterEach(() => {
  act(() => toast.dismiss());
  cleanup();
  vi.useRealTimers();
});

const toasts = () => [...document.querySelectorAll<HTMLElement>('[data-slot="toast"]')];

describe('toasts (owner, 2026-12-19)', () => {
  it('shows how a change ended at the bottom right, and lets «saved» go after 5 s', () => {
    vi.useFakeTimers();
    render(<Toaster />);
    act(() => {
      toast.done('Atlas CRM for Olena Kovalenko now runs Mon 16 Nov 10:00 – 14:00.');
    });
    const [saved] = toasts();
    expect(saved?.textContent).toContain('Atlas CRM for Olena Kovalenko now runs');
    expect(saved?.getAttribute('data-tone')).toBe('done');
    expect(saved?.querySelector('svg.lucide-circle-check')).not.toBeNull();
    expect(document.querySelector('[data-slot="toaster"]')?.className.split(' ')).toEqual(
      expect.arrayContaining(['fixed', 'right-4', 'bottom-4']),
    );
    act(() => vi.advanceTimersByTime(5100));
    expect(toasts().filter((t) => !t.hasAttribute('data-ending-style'))).toHaveLength(0);
  });

  it('keeps a refusal until it is dismissed, as an alert', () => {
    vi.useFakeTimers();
    render(<Toaster />);
    act(() => {
      toast.refused('Someone else changed this allocation. It was put back.');
    });
    act(() => vi.advanceTimersByTime(60_000));
    const [refusal] = toasts();
    expect(refusal?.textContent).toContain('Someone else changed this allocation.');
    expect(refusal?.getAttribute('role')).toBe('alertdialog');
    expect(refusal?.querySelector('svg.lucide-triangle-alert')).not.toBeNull();
    // Base UI announces it through its own alert region and hides the card from assistive tech
    // until it is focused; the close button is still there to click.
    act(() => {
      fireEvent.click(refusal?.querySelector('button[aria-label="Dismiss"]') as HTMLElement);
    });
    expect(toasts().filter((t) => !t.hasAttribute('data-ending-style'))).toHaveLength(0);
  });

  it('shows one at a time: the newest replaces what was there', () => {
    render(<Toaster />);
    act(() => {
      toast.refused('It was put back.');
      toast.done('Saved.');
    });
    const shown = toasts().filter((t) => !t.hasAttribute('data-ending-style'));
    expect(shown.map((t) => t.textContent)).toEqual(['Saved.']);
  });

  it('tells the caller when its toast closes', () => {
    const onClose = vi.fn();
    render(<Toaster />);
    act(() => {
      toast.done('Project Atlas CRM created.', { onClose });
    });
    act(() => toast.dismiss());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
