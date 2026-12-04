import type { DayCell } from '@arv/contracts/scheduling';
import { PlusIcon } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { cn } from '~/shared/lib/utils';
import { Button } from '~/shared/ui/button';
import { Popover, PopoverContent } from '~/shared/ui/popover';
import { dayName, dayRangeName, selectionTerms, type WorkingRow, workingDaysIn } from '../day-view';
import { AllocationEditingContext, useAllocationEditing } from './allocation-popover';

// Starting a change from the day view (schedule-daily-view AC-09, AC-11, flow 7): an editor selects
// one continuous range of days in one resource's row — by pointer (press and drag, or shift-click)
// or by keyboard — and a small menu next to it opens the existing «New allocation» or «Book leave»
// form with that resource and those dates. Viewers without edit-allocations, past days and phones
// get no selection; on phones bars only show their read-only details (PRD §3).

const PHONE = '(max-width: 639px)';

const subscribePhone = (onChange: () => void) => {
  if (typeof matchMedia !== 'function') return () => {};
  const media = matchMedia(PHONE);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
};

/** Below the `sm` breakpoint the board's day view is view only. Never a phone on the server. */
export function useIsPhone() {
  return useSyncExternalStore(
    subscribePhone,
    () => typeof matchMedia === 'function' && matchMedia(PHONE).matches,
    () => false,
  );
}

/** The row a selection lives in: a resource's row, or their row under a project. */
export type DayRowTarget = {
  /** Unique per rendered row (a resource can appear under several projects). */
  readonly key: string;
  readonly employeeId: string;
  readonly employeeName: string;
  /** The project of a by-project row, to prefill. */
  readonly projectId: string | null;
  /**
   * The person's working-day start and days (schedule-effort-allocations T17): «New allocation»
   * then opens at the first selected day's working-day start with the selection's working hours
   * as the estimate (AC-13). Absent where the row has no working hours to read.
   */
  readonly working?: WorkingRow;
};

type Selection = {
  readonly target: DayRowTarget;
  /** Where the range started; shift and drag extend from here. */
  readonly anchor: string;
  readonly from: string;
  readonly to: string;
  /** A pointer is still pressed: the menu waits until it is released. */
  readonly dragging: boolean;
};

type DaySelection = {
  readonly today: string;
  readonly selection: Selection | null;
  /** The cell that holds the row's tab stop (roving tabindex). */
  readonly focused: { readonly row: string; readonly date: string } | null;
  readonly select: (target: DayRowTarget, date: string, extend: boolean, dragging: boolean) => void;
  readonly focus: (row: string, date: string) => void;
  readonly clear: () => void;
  readonly start: (kind: 'allocation' | 'leave') => void;
  /** «Book leave» is offered too (not where leave stays as it is, own-schedule-editing AC-08). */
  readonly leave: boolean;
  /** The open menu (rendered in a portal, outside the row). */
  readonly menu: React.RefObject<HTMLDivElement | null>;
};

const DaySelectionContext = createContext<DaySelection | null>(null);

/**
 * Wraps a day grid: holds the one selection of the grid (never across rows) and, on phones, makes
 * the bars read only. Without the board's editing context, or without edit-allocations, nothing is
 * selectable (AC-11).
 */
export function DaySelectionScope({ children }: { children: React.ReactNode }) {
  const editing = useAllocationEditing();
  const phone = useIsPhone();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [focused, setFocused] = useState<DaySelection['focused']>(null);
  const menu = useRef<HTMLDivElement>(null);
  const enabled = Boolean(editing?.canEdit && editing.startFromDays) && !phone;

  const dragging = selection?.dragging ?? false;
  const selected = selection !== null;
  useEffect(() => {
    if (!dragging) return;
    const release = () => setSelection((s) => (s ? { ...s, dragging: false } : s));
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, [dragging]);
  useEffect(() => {
    if (!selected || dragging) return;
    // A press anywhere but the selectable days and the menu drops the selection.
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-day-select],[data-day-menu]')) return;
      setSelection(null);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [selected, dragging]);

  const select = useCallback<DaySelection['select']>((target, date, extend, dragging) => {
    setSelection((s) => {
      if (extend && s && s.target.key === target.key) {
        const [from, to] = s.anchor <= date ? [s.anchor, date] : [date, s.anchor];
        return { ...s, from, to, dragging };
      }
      return { target, anchor: date, from: date, to: date, dragging };
    });
  }, []);
  const clear = useCallback(() => setSelection(null), []);
  const focus = useCallback((row: string, date: string) => setFocused({ row, date }), []);
  const start = useCallback(
    (kind: 'allocation' | 'leave') => {
      if (!selection) return;
      const { target, from, to } = selection;
      setSelection(null);
      editing?.startFromDays?.(kind, {
        employeeId: target.employeeId,
        projectId: target.projectId,
        from,
        to,
        // Work opens at the first day's working-day start with the days' working hours (AC-13);
        // leave stays whole days.
        ...(kind === 'allocation' && target.working
          ? selectionTerms(target.working, from, to)
          : {}),
      });
    },
    [selection, editing],
  );

  const value = useMemo<DaySelection | null>(
    () =>
      enabled && editing
        ? {
            today: editing.today,
            selection,
            focused,
            select,
            focus,
            clear,
            start,
            leave: !editing.leaveStatic,
            menu,
          }
        : null,
    [enabled, editing, selection, focused, select, focus, clear, start],
  );
  const bars = useMemo(
    () => (phone && editing ? { ...editing, canEdit: false } : editing),
    [phone, editing],
  );
  return (
    <AllocationEditingContext.Provider value={bars}>
      <DaySelectionContext.Provider value={value}>{children}</DaySelectionContext.Provider>
    </AllocationEditingContext.Provider>
  );
}

/** Days in the range the resource is there to work (see `workingDaysIn`). */
const workingDays = (days: ReadonlyArray<DayCell>, from: string, to: string) =>
  workingDaysIn(days, from, to).length;

const ringEdges = (first: boolean, last: boolean) =>
  [
    'inset 0 1px 0 var(--ring)',
    'inset 0 -1px 0 var(--ring)',
    first ? 'inset 1px 0 0 var(--ring)' : null,
    last ? 'inset -1px 0 0 var(--ring)' : null,
  ]
    .filter(Boolean)
    .join(', ');

/**
 * A day cell's selection layer: a button over the cell. Pointer: press to select a day, drag or
 * shift-click to stretch the range along the row. Keyboard: one tab stop per row, ←/→ move along
 * it, Shift+←/→ stretch the range, Enter or Space selects the day (and, inside the range, moves to
 * the menu), Esc cancels. Renders nothing for viewers, phones and past days.
 */
export function DaySelectCell({
  target,
  date,
  firstDate,
  days,
  description,
}: {
  target: DayRowTarget;
  date: string;
  /** The day's state as the cell reads it («Free, 0 of 8 hours»…): the button's description. */
  description: string;
  /** The row's first selectable day: its tab stop until another day is focused. */
  firstDate: string | undefined;
  days: ReadonlyArray<DayCell>;
}) {
  const ctx = useContext(DaySelectionContext);
  const descriptionId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  if (!ctx || date < ctx.today) return null;
  const { selection, focused } = ctx;
  const mine = selection?.target.key === target.key ? selection : null;
  const inRange = mine !== null && mine.from <= date && date <= mine.to;
  const tabStop = focused?.row === target.key ? focused.date === date : date === firstDate;

  // Enter or Space: select the day, or — inside the range — move to the menu.
  const activate = (shift: boolean) => {
    if (inRange && !mine.dragging) {
      ctx.menu.current?.querySelector<HTMLButtonElement>('button')?.focus();
    } else ctx.select(target, date, shift, false);
  };
  const onKeyUp = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ') return;
    event.preventDefault();
    activate(event.shiftKey);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const cells = [
        ...(button.closest('tr')?.querySelectorAll<HTMLButtonElement>('[data-day-select]') ?? []),
      ];
      const next = cells[cells.indexOf(button) + (event.key === 'ArrowRight' ? 1 : -1)];
      if (!next) return;
      next.focus();
      const nextDate = next.dataset.date;
      if (event.shiftKey && nextDate) {
        if (!mine) ctx.select(target, date, false, false);
        ctx.select(target, nextDate, true, false);
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      activate(event.shiftKey);
    } else if (event.key === ' ') {
      // Space acts on keyup: moving the focus on keydown would let the keyup press the menu's
      // «New allocation». Cancelling keydown keeps the browser from clicking the day itself.
      event.preventDefault();
    } else if (event.key === 'Escape' && selection) {
      event.preventDefault();
      ctx.clear();
    }
  };

  const first = inRange && date === mine.from;
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-day-select=""
        data-date={date}
        tabIndex={tabStop ? 0 : -1}
        aria-pressed={inRange}
        aria-label={`Select ${dayName(date)} for ${target.employeeName}`}
        aria-describedby={descriptionId}
        onFocus={() => ctx.focus(target.key, date)}
        onPointerDown={(event) => {
          if (event.button !== 0 || event.pointerType === 'touch') return;
          ctx.select(target, date, event.shiftKey, true);
        }}
        onPointerEnter={() => {
          if (mine?.dragging) ctx.select(target, date, true, true);
        }}
        // A mouse press already selected; this covers clicks from assistive tech and touch.
        onClick={(event) => ctx.select(target, date, event.shiftKey, false)}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        className={cn(
          'absolute inset-0 z-[1] cursor-cell outline-none select-none hover:bg-ring/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
          inRange && 'bg-ring/10 hover:bg-ring/10',
        )}
        style={inRange ? { boxShadow: ringEdges(first, date === mine.to) } : undefined}
      />
      <span id={descriptionId} className="sr-only">
        {description}
      </span>
      {first && !mine.dragging ? (
        <DaySelectionMenu
          heading={`${target.employeeName} · ${dayRangeName(mine.from, mine.to)} · ${workingDaysText(workingDays(days, mine.from, mine.to))}`}
          menuRef={ctx.menu}
          anchor={buttonRef}
          onStart={ctx.start}
          leave={ctx.leave}
          onCancel={() => {
            const row = buttonRef.current?.closest('tr');
            ctx.clear();
            row
              ?.querySelector<HTMLButtonElement>(`[data-day-select][data-date="${mine.to}"]`)
              ?.focus();
          }}
        />
      ) : null}
    </>
  );
}

const workingDaysText = (n: number) => `${n} working day${n === 1 ? '' : 's'}`;

/**
 * The menu anchored under the selection's first day: «New allocation», «Book leave», Esc to cancel.
 * It is rendered in a portal so the grid's horizontal scroll cannot clip it and the sticky header
 * cannot cover it. It opens without taking the focus (the keyboard stays on the days until Enter
 * or Space on a selected day moves it here); the selection, not the popover, decides when it
 * closes, so the popover's own dismissals are ignored.
 */
function DaySelectionMenu({
  menuRef,
  anchor,
  heading,
  onStart,
  leave,
  onCancel,
}: {
  menuRef: React.RefObject<HTMLDivElement | null>;
  anchor: React.RefObject<HTMLButtonElement | null>;
  heading: string;
  onStart: (kind: 'allocation' | 'leave') => void;
  /** Offer «Book leave» next to «New allocation». */
  leave: boolean;
  /** Cancels the selection and returns the focus to its last day. */
  onCancel: () => void;
}) {
  return (
    <Popover open onOpenChange={() => {}}>
      <PopoverContent
        ref={menuRef}
        anchor={anchor}
        side="bottom"
        align="start"
        sideOffset={8}
        initialFocus={false}
        finalFocus={false}
        role="dialog"
        aria-label="Selected days"
        data-day-menu=""
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          onCancel();
        }}
        className="w-max max-w-80 gap-2.5 p-3"
      >
        <p className="num text-[13px] leading-[18px] font-semibold">{heading}</p>
        <div className="flex gap-2">
          <Button size="sm" aria-haspopup="dialog" onClick={() => onStart('allocation')}>
            <PlusIcon aria-hidden="true" />
            New allocation
          </Button>
          {leave ? (
            <Button
              size="sm"
              variant="outline"
              aria-haspopup="dialog"
              onClick={() => onStart('leave')}
            >
              Book leave
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">
          <kbd className="rounded border border-border px-1 font-mono text-[11px] text-foreground">
            Esc
          </kbd>{' '}
          to cancel
        </p>
      </PopoverContent>
    </Popover>
  );
}
