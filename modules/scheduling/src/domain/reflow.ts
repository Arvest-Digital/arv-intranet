import { Option } from 'effect';
import { addDays, type IsoDate } from './capacity';
import { type DayPiece, type FlaggedPiece, flagPiece, type Instant, layout } from './layout';
import { type WorkCalendar, withoutEmploymentEnd, workingSlotOn } from './work-calendar';
import { freeSpans } from './working-hours';

/**
 * Reflow of one person's queue (schedule-effort-allocations ADR-0001, BRIEF D-04–D-08, D-10, D-17;
 * AC-03–AC-05, AC-07, AC-08, AC-10). Pure and synchronous: the gesture outcome table calls it once
 * per step (T10). Rules fixed here, beyond the ADR (T04 notes, ADR-0001 «Rulings after acceptance»):
 *
 * - **Gap** (D-05): two neighbours are contiguous when no free working time lies between the end of
 *   one and the start of the next. Nights, non-working days, holidays, leave and fixed blocks are
 *   not working time, so they never make a gap; one free working minute does.
 * - **Push** (insert, move, growth): each allocation behind the change that the new layout now
 *   overlaps is laid out again from the previous one's new end; the first one it does not overlap
 *   stops the ripple, so a gap absorbs growth first.
 * - **Pull** (shrink, remove, a freed working day): each allocation contiguous with the previous
 *   one's old end follows its new end; the first one after a gap stops the ripple. A manual pull
 *   (shrink, remove, a move away) never crosses a day (D-22): an allocation that starts on a later
 *   day than the previous one's old end stays put. An event (`recalculate`) pulls as before.
 * - **Move** changes only the start (AC-09): the allocation leaves its old place without a pull (its
 *   old slot stays free) and is inserted at the new start, splitting what it lands inside (D-06)
 *   and pushing the chain behind it.
 * - **Split** (D-06): an insert or move whose start falls inside another allocation (working time of
 *   it both before and after the start) cuts it there. A start at an allocation's own start puts the
 *   new one before it, which is then pushed.
 * - **Closed projects** (ruling 2026-11-28): allocations of a project closed before today are fixed
 *   blocks. They never move; reflow treats their pieces like non-working time, and an allocation
 *   that would run through one is split around it (the part after it is `createdBySplit`).
 * - **Limits** (ruling 2026-11-28, option B on D-17): layouts keep going past the employment end over
 *   the usual weekly pattern; pieces past it or past the project close date are flagged.
 * - **Floor** (D-08): only `recalculate` has one, a date: no piece before it ever changes.
 * - **Join** (D-20, AC-23): after the operation, two neighbours in the queue (consecutive, no other
 *   allocation between them, whatever non-working time lies between) that are parts of one split
 *   (same `splitRoot`, or one is the other's root) become one: the earlier stays, takes the later
 *   one's estimate laid out from its own end (filling any gap between them), keeps its start,
 *   project and title; the later one goes (`joined`). Repeated along the queue, so a double split
 *   joins transitively. Fixed blocks never join. Under a floor (`recalculate`), a part with a
 *   piece before the floor is never joined away: events never rewrite the past. Only parts that
 *   touch join (D-22, owner 2026-12-11): the earlier one ends exactly where the later one starts,
 *   so a part later on the same day stays where it is until the earlier one grows into it.
 * - **One day each** (D-22, AC-25): last of all, every allocation that is not a fixed block and has
 *   pieces on more than one day is cut into one allocation per day: the first keeps its id and
 *   start, every later day becomes a `createdBySplit` part (same project, title and mode) starting
 *   at its piece. A cut moves no time, so the parts touch the past only as far as the allocation
 *   they come from did. Under a floor (`recalculate`) an allocation with a piece before it is not
 *   cut: events never rewrite the past.
 * - **By the clock** (overtime BRIEF D-01–D-03, defaults; AC-05–AC-09): an allocation carries its
 *   layout mode (`byClock`), and every layout of it uses its own mode: laid out afresh from a start
 *   (insert, move, push, pull, a split's later part, an event) or grown or joined from its own end,
 *   it runs in clock time, past 24:00 on from 00:00 of the next open day (D-09). The gap
 *   before a by-clock allocation is measured in clock time: any free clock time (not a fixed block)
 *   between the previous one's old end and its start is a gap, so an evening or Saturday block that
 *   does not touch the allocation before it stays put on a pull; one starting exactly at that end is
 *   contiguous and pulled. Push is unchanged: started before the previous one's new end, it moves
 *   there. Parts of a split by-clock allocation are by the clock, the later one from the end of what
 *   split it; a join keeps the mode of the part that stays.
 * - **Relayout** (`relayout`, a mode change): the allocation is laid out again from its start (or
 *   the end of the one before it, if later, which then becomes its start) with its own mode and
 *   estimate; the chain behind is pushed or pulled as for a resize.
 */

/** A stored work allocation of the person, as the repository loads it. */
export interface QueuedAllocation {
  readonly id: string;
  readonly projectId: string;
  readonly title: string | null;
  readonly start: Instant;
  readonly estimateMinutes: number;
  /** The stored layout (D-03): kept as saved unless this reflow moves the allocation. */
  readonly pieces: ReadonlyArray<DayPiece>;
  /** Last day the project accepts work; a date before `today` makes the allocation a fixed block. */
  readonly projectCloseDate: IsoDate | null;
  /**
   * For a part a split made (D-06): the original allocation the split started from, through any
   * number of splits (D-20). Null or left out for an allocation that was never split off.
   */
  readonly splitRoot?: string | null;
  /**
   * Laid out by the clock (overtime D-01, D-09): in clock time, past 24:00 on from 00:00. False or
   * left out for an ordinary allocation, laid out over the working window only.
   */
  readonly byClock?: boolean;
}

/** A new allocation to insert: no layout yet. */
export type NewAllocation = Omit<QueuedAllocation, 'pieces' | 'splitRoot'>;

export type ReflowOperation =
  | { readonly kind: 'insert'; readonly allocation: NewAllocation }
  | { readonly kind: 'move'; readonly id: string; readonly start: Instant }
  | { readonly kind: 'resizeEnd'; readonly id: string; readonly estimateMinutes: number }
  /**
   * Lays `id` out again from its start with its own mode and estimate, as the queue holds them
   * (overtime: its mode changed, the start did not); the chain behind is pushed or pulled.
   */
  | { readonly kind: 'relayout'; readonly id: string }
  /**
   * Removes `id`, and with it every allocation in `also` (the other parts of its split, D-21,
   * AC-24): removed one after the other in time order, the chain closing up behind each (AC-05).
   */
  | { readonly kind: 'remove'; readonly id: string; readonly also?: ReadonlyArray<string> }
  /**
   * A change to the work calendar (D-07): `before` is the calendar the stored layouts were made on,
   * the context's calendar is the new one. Nothing before `floor` (today, D-08) moves.
   */
  | { readonly kind: 'recalculate'; readonly before: WorkCalendar; readonly floor: IsoDate };

export interface ReflowContext {
  /** The person's work calendar now (after the change, for `recalculate`). */
  readonly calendar: WorkCalendar;
  readonly today: IsoDate;
  /** Ids for parts created by a split. */
  readonly newId: () => string;
}

/**
 * What happened to an allocation. `inserted` / `edited`: the operation's own allocation.
 * `shifted` (manual change) / `reflowed` (`recalculate`): moved by the change, estimate kept.
 * `split`: cut, the rest went to `createdBySplit` parts (`splitOf` names it).
 * `joined`: a stored part that took a neighbouring part of the same split (D-20); the part it took
 * is listed in `ReflowResult.joined`.
 */
export type ReflowChange =
  | 'unchanged'
  | 'inserted'
  | 'edited'
  | 'shifted'
  | 'reflowed'
  | 'split'
  | 'createdBySplit'
  | 'joined';

export interface ReflowedAllocation {
  readonly id: string;
  readonly projectId: string;
  readonly title: string | null;
  readonly start: Instant;
  readonly estimateMinutes: number;
  readonly pieces: ReadonlyArray<FlaggedPiece>;
  /** The end of the last piece; the start when there is none. */
  readonly end: Instant;
  /** Estimate no working time could take (incomplete record): needs attention like overflow. */
  readonly unplacedMinutes: number;
  readonly change: ReflowChange;
  /** For a `createdBySplit` part: the allocation it was cut from. */
  readonly splitOf: string | null;
  /** The original of the split this part comes from (D-20); null for one never split off. */
  readonly splitRoot: string | null;
  /** Laid out by the clock (overtime D-01); a split part has its original's mode. */
  readonly byClock: boolean;
  /** A closed project's allocation: a fixed block. */
  readonly fixed: boolean;
  /** The change touches days before today (D-09: confirm before saving). */
  readonly touchesPast: boolean;
  /** Any piece past a limit (D-17, AC-08: needs attention). */
  readonly overflow: { readonly pastEmploymentEnd: boolean; readonly pastProjectClose: boolean };
}

export interface ReflowResult {
  /** Every work allocation of the person after the change, in time order. */
  readonly queue: ReadonlyArray<ReflowedAllocation>;
  /** The allocations a `remove` removed, in time order (one, or the parts of a split, D-21). */
  readonly removed: ReadonlyArray<{ readonly id: string; readonly touchesPast: boolean }>;
  /**
   * Stored allocations removed because they joined the part before them (D-20), with the part they
   * joined (`into`). A part the same operation created and joined is simply never created.
   */
  readonly joined: ReadonlyArray<{
    readonly id: string;
    readonly into: string;
    readonly touchesPast: boolean;
  }>;
  readonly touchesPast: boolean;
}

// ---------------------------------------------------------------------------------------------
// Instants and pieces

const cmp = (a: Instant, b: Instant): number =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.minute - b.minute;
const later = (a: Instant, b: Instant): Instant => (cmp(a, b) >= 0 ? a : b);

const minutesOf = (pieces: ReadonlyArray<DayPiece>): number =>
  pieces.reduce((sum, p) => sum + p.endsAtMinute - p.startsAtMinute, 0);

/** The parts of `pieces` before `at`. */
const cutBefore = (pieces: ReadonlyArray<DayPiece>, at: Instant): DayPiece[] => {
  const kept: DayPiece[] = [];
  for (const p of pieces) {
    if (p.date < at.date) kept.push(p);
    else if (p.date === at.date && p.startsAtMinute < at.minute) {
      kept.push({ ...p, endsAtMinute: Math.min(p.endsAtMinute, at.minute) });
    }
  }
  return kept;
};

/** The first `minutes` of `pieces`. */
const firstMinutes = (pieces: ReadonlyArray<DayPiece>, minutes: number): DayPiece[] => {
  const kept: DayPiece[] = [];
  let left = minutes;
  for (const p of pieces) {
    if (left <= 0) break;
    const take = Math.min(left, p.endsAtMinute - p.startsAtMinute);
    kept.push({ ...p, endsAtMinute: p.startsAtMinute + take });
    left -= take;
  }
  return kept;
};

/** `a` then `b`, joining a last and first piece that meet on the same day. */
const joinPieces = (a: ReadonlyArray<DayPiece>, b: ReadonlyArray<DayPiece>): DayPiece[] => {
  const last = a[a.length - 1];
  const first = b[0];
  if (last && first && last.date === first.date && last.endsAtMinute === first.startsAtMinute) {
    return [...a.slice(0, -1), { ...last, endsAtMinute: first.endsAtMinute }, ...b.slice(1)];
  }
  return [...a, ...b];
};

const samePieces = (a: ReadonlyArray<DayPiece>, b: ReadonlyArray<DayPiece>): boolean =>
  a.length === b.length &&
  a.every(
    (p, i) =>
      p.date === b[i]?.date &&
      p.startsAtMinute === b[i]?.startsAtMinute &&
      p.endsAtMinute === b[i]?.endsAtMinute,
  );

// ---------------------------------------------------------------------------------------------
// Working entries

interface Entry {
  readonly id: string;
  readonly projectId: string;
  readonly title: string | null;
  readonly start: Instant;
  readonly estimateMinutes: number;
  readonly pieces: ReadonlyArray<DayPiece>;
  readonly projectCloseDate: IsoDate | null;
  readonly change: ReflowChange;
  readonly splitOf: string | null;
  readonly splitRoot: string | null;
  readonly byClock: boolean;
  readonly fixed: boolean;
  /** The stored allocation it continues (same id), null for a new one. */
  readonly stored: QueuedAllocation | null;
  /**
   * A joined entry (D-20): the stored layout of every part it took, its own included, so the past
   * check compares the time they covered rather than one part's pieces.
   */
  readonly joinedFrom?: ReadonlyArray<DayPiece> | undefined;
  /**
   * A day part of a cut (D-22): whether the allocation it was cut from touches the past. A cut
   * moves no time, so every part answers that, not its own pieces.
   */
  readonly cutTouchesPast?: boolean | undefined;
}

const firstStart = (e: Pick<Entry, 'start' | 'pieces'>): Instant => {
  const first = e.pieces[0];
  return first ? { date: first.date, minute: first.startsAtMinute } : e.start;
};

const lastEnd = (e: Pick<Entry, 'start' | 'pieces'>): Instant => {
  const last = e.pieces[e.pieces.length - 1];
  return last ? { date: last.date, minute: last.endsAtMinute } : e.start;
};

/** The original a part was split from (D-20); an allocation never split off is its own. */
const rootOf = (e: Pick<Entry, 'id' | 'splitRoot'>): string => e.splitRoot ?? e.id;

const fromStored = (q: QueuedAllocation, today: IsoDate, targets: ReadonlySet<string>): Entry => ({
  ...q,
  change: 'unchanged',
  splitOf: null,
  splitRoot: q.splitRoot ?? null,
  byClock: q.byClock ?? false,
  fixed: !targets.has(q.id) && q.projectCloseDate !== null && q.projectCloseDate < today,
  stored: q,
});

// ---------------------------------------------------------------------------------------------
// Laying out around fixed blocks

interface Timeline {
  /** The calendar layouts use: the context's, without the employment end (option B). */
  readonly calendar: WorkCalendar;
  /** Fixed blocks' pieces per date, by start. */
  readonly obstacles: ReadonlyMap<IsoDate, ReadonlyArray<DayPiece>>;
}

const indexObstacles = (fixed: ReadonlyArray<Entry>): Map<IsoDate, DayPiece[]> =>
  indexPieces(fixed.flatMap((e) => e.pieces));

/** `pieces` per date, by start. */
const indexPieces = (pieces: ReadonlyArray<DayPiece>): Map<IsoDate, DayPiece[]> => {
  const byDate = new Map<IsoDate, DayPiece[]>();
  for (const p of pieces) {
    byDate.set(p.date, [...(byDate.get(p.date) ?? []), p]);
  }
  for (const list of byDate.values()) list.sort((a, b) => a.startsAtMinute - b.startsAtMinute);
  return byDate;
};

/** `at`, or the end of the fixed block it falls inside. */
const escapeObstacles = (tl: Timeline, at: Instant): Instant => {
  let current = at;
  for (const o of tl.obstacles.get(at.date) ?? []) {
    if (o.startsAtMinute <= current.minute && current.minute < o.endsAtMinute) {
      current = { date: at.date, minute: o.endsAtMinute };
    }
  }
  return current;
};

/** The first fixed block piece any of `pieces` runs into. */
const firstHit = (tl: Timeline, pieces: ReadonlyArray<DayPiece>): DayPiece | undefined => {
  for (const p of pieces) {
    const hit = (tl.obstacles.get(p.date) ?? []).find(
      (o) => o.startsAtMinute < p.endsAtMinute && o.endsAtMinute > p.startsAtMinute,
    );
    if (hit) return hit;
  }
  return undefined;
};

interface Part {
  readonly start: Instant;
  readonly pieces: ReadonlyArray<DayPiece>;
  readonly minutes: number;
  /** A fixed block came between the requested start and this part. */
  readonly afterObstacle: boolean;
}

/**
 * Lays `minutes` out from `start`, stopping at each fixed block and going on after it: one part per
 * uninterrupted stretch (each becomes its own allocation). Always at least one part.
 *
 * `clockDay`: the start day of a by-clock allocation (overtime D-01), open by the clock wherever
 * on it the layout (re)starts; null for an ordinary one. Every other day is the working window.
 */
const layAround = (
  tl: Timeline,
  start: Instant,
  minutes: number,
  clockDay: IsoDate | null,
): { readonly parts: ReadonlyArray<Part>; readonly unplaced: number } => {
  const parts: Part[] = [];
  let cursor = start;
  let remaining = minutes;
  let skipped = false;
  // Terminates: each turn either finishes or passes one of the finitely many fixed pieces.
  for (;;) {
    const escaped = escapeObstacles(tl, cursor);
    if (cmp(escaped, cursor) !== 0) skipped = true;
    cursor = escaped;
    // By the clock wherever it (re)starts (overtime D-09: clock time runs on past midnight).
    const laid = layout(cursor, remaining, tl.calendar, clockDay !== null);
    const hit = firstHit(tl, laid.pieces);
    if (hit === undefined) {
      parts.push({
        start: cursor,
        pieces: laid.pieces,
        minutes: remaining - laid.overflowMinutes,
        afterObstacle: skipped,
      });
      return { parts, unplaced: laid.overflowMinutes };
    }
    const cut = cutBefore(laid.pieces, { date: hit.date, minute: hit.startsAtMinute });
    const taken = minutesOf(cut);
    if (taken > 0) {
      parts.push({ start: cursor, pieces: cut, minutes: taken, afterObstacle: skipped });
      remaining -= taken;
    }
    cursor = { date: hit.date, minute: hit.endsAtMinute };
    skipped = true;
  }
};

/** Free working minutes from `from` to `to` over `calendar`, fixed blocks not counted. */
const hasFreeTimeBetween = (
  calendar: WorkCalendar,
  tl: Timeline,
  from: Instant,
  to: Instant,
): boolean => {
  for (let date = from.date; date <= to.date; date = addDays(date, 1)) {
    const slot = workingSlotOn(calendar, date);
    if (Option.isNone(slot)) continue;
    const within = {
      startMinute: Math.max(slot.value.startMinute, date === from.date ? from.minute : 0),
      endMinute: Math.min(slot.value.endMinute, date === to.date ? to.minute : 1440),
    };
    if (within.endMinute <= within.startMinute) continue;
    const busy = (tl.obstacles.get(date) ?? []).map((o) => ({
      startMinute: o.startsAtMinute,
      endMinute: o.endsAtMinute,
    }));
    if (freeSpans(within, busy).length > 0) return true;
  }
  return false;
};

/**
 * Free clock time from `from` to `to`, fixed blocks not counted (overtime: the gap before a
 * by-clock allocation, measured in clock time).
 */
const hasFreeClockTimeBetween = (tl: Timeline, from: Instant, to: Instant): boolean => {
  for (let date = from.date; date <= to.date; date = addDays(date, 1)) {
    const within = {
      startMinute: date === from.date ? from.minute : 0,
      endMinute: date === to.date ? to.minute : 1440,
    };
    if (within.endMinute <= within.startMinute) continue;
    const busy = (tl.obstacles.get(date) ?? []).map((o) => ({
      startMinute: o.startsAtMinute,
      endMinute: o.endsAtMinute,
    }));
    if (freeSpans(within, busy).length > 0) return true;
  }
  return false;
};

/** The clock day of an allocation laid out afresh from `from`: that day when it is by the clock. */
const clockDayFrom = (e: Pick<Entry, 'byClock'>, from: Instant): IsoDate | null =>
  e.byClock ? from.date : null;

/** The clock day of an allocation that goes on from its own end: its own start day. */
const ownClockDay = (e: Pick<Entry, 'byClock' | 'start'>): IsoDate | null =>
  e.byClock ? e.start.date : null;

/**
 * `base` with its layout replaced by `parts`: the first part keeps the id, later ones are new
 * `createdBySplit` allocations. A stored entry that comes out the same stays `unchanged`.
 * `head.pieces` is a head kept as stored (resize growth, a recalculate's past), joined to the first
 * part unless a fixed block came between; `head.start` overrides the start (the operation's own).
 */
const fromParts = (
  base: Entry,
  laid: { readonly parts: ReadonlyArray<Part>; readonly unplaced: number },
  change: ReflowChange,
  ctx: ReflowContext,
  head: { readonly pieces: ReadonlyArray<DayPiece>; readonly start: Instant | null } = {
    pieces: [],
    start: null,
  },
): Entry[] => {
  const first = laid.parts[0];
  const takesFirst = first !== undefined && (!first.afterObstacle || head.pieces.length === 0);
  const parts = takesFirst ? laid.parts.slice(1) : laid.parts;
  const ownPieces =
    takesFirst && first !== undefined ? joinPieces(head.pieces, first.pieces) : [...head.pieces];
  const ownMinutes = minutesOf(ownPieces);
  const extras = parts.map((part, i) => ({ part, unplaced: i === parts.length - 1 }));
  const own: Entry = {
    ...base,
    start:
      head.start ??
      (ownPieces.length > 0
        ? firstStart({ start: base.start, pieces: ownPieces })
        : (first?.start ?? base.start)),
    pieces: ownPieces,
    estimateMinutes: ownMinutes + (extras.length === 0 ? laid.unplaced : 0),
    change: extras.length > 0 && change !== 'inserted' && change !== 'edited' ? 'split' : change,
  };
  const splitOf = base.splitOf ?? base.id;
  const splitRoot = rootOf(base);
  const created: Entry[] = extras.map(({ part, unplaced }) => ({
    ...base,
    id: ctx.newId(),
    start: firstStart({ start: part.start, pieces: part.pieces }),
    pieces: part.pieces,
    estimateMinutes: part.minutes + (unplaced ? laid.unplaced : 0),
    change: 'createdBySplit',
    splitOf,
    splitRoot,
    stored: null,
    joinedFrom: undefined,
  }));
  const s = base.stored;
  if (
    created.length === 0 &&
    base.change === 'unchanged' &&
    s !== null &&
    own.estimateMinutes === s.estimateMinutes &&
    samePieces(own.pieces, s.pieces)
  ) {
    return [base];
  }
  return [own, ...created];
};

// ---------------------------------------------------------------------------------------------
// The ripple

interface RippleMode {
  readonly pull: boolean;
  /** `recalculate`: lay every allocation out again over the new calendar, never stop early. */
  readonly relayoutAll: boolean;
  readonly floor: Instant | null;
  /** The calendar contiguity is judged on: the one the stored layouts were made on. */
  readonly contiguity: WorkCalendar;
  readonly moved: 'shifted' | 'reflowed';
}

/** Pushes or pulls `rest` (time order) behind a change whose new end is `cursor`. */
const ripple = (
  tl: Timeline,
  rest: ReadonlyArray<Entry>,
  start: { readonly cursor: Instant; readonly oldEnd: Instant | null },
  mode: RippleMode,
  ctx: ReflowContext,
): Entry[] => {
  const out: Entry[] = [];
  let { cursor, oldEnd } = start;
  for (let i = 0; i < rest.length; i++) {
    const b = rest[i] as Entry;
    if (b.fixed) {
      out.push(b);
      continue;
    }
    const bStart = firstStart(b);
    const overlapped = cmp(cursor, bStart) > 0;
    // The gap before a by-clock allocation is clock time (overtime), before any other working time.
    // A manual pull stays on its day (D-22): work on a later day keeps its place.
    const contiguous =
      mode.pull &&
      oldEnd !== null &&
      (mode.relayoutAll || bStart.date === oldEnd.date) &&
      !(b.byClock
        ? hasFreeClockTimeBetween(tl, oldEnd, bStart)
        : hasFreeTimeBetween(mode.contiguity, tl, oldEnd, bStart));
    let from: Instant;
    if (overlapped || contiguous) from = cursor;
    else if (mode.relayoutAll) from = later(b.start, cursor);
    else {
      out.push(...rest.slice(i));
      break;
    }
    if (mode.floor !== null) from = later(from, mode.floor);
    // Held at the floor while its start lies before it (a by-clock start on leave, laid out like
    // ordinary work): the floor day is one of its later days, the working window.
    const heldAtFloor =
      mode.floor !== null && cmp(from, mode.floor) === 0 && cmp(b.start, mode.floor) < 0;
    const clockDay = heldAtFloor ? null : clockDayFrom(b, from);
    const moved = fromParts(b, layAround(tl, from, b.estimateMinutes, clockDay), mode.moved, ctx);
    out.push(...moved);
    oldEnd = lastEnd(b);
    cursor = lastEnd(moved[moved.length - 1] as Entry);
  }
  return out;
};

const manual = (calendar: WorkCalendar, pull: boolean): RippleMode => ({
  pull,
  relayoutAll: false,
  floor: null,
  contiguity: calendar,
  moved: 'shifted',
});

// ---------------------------------------------------------------------------------------------
// Operations

/** Puts `x` (no layout yet) at its start: split what it lands inside, push what follows. */
const insertAt = (
  tl: Timeline,
  entries: ReadonlyArray<Entry>,
  x: Entry,
  ctx: ReflowContext,
): Entry[] => {
  const at = x.start;
  const inside = entries.find((e) => {
    if (e.fixed) return false;
    const before = minutesOf(cutBefore(e.pieces, at));
    return before > 0 && before < minutesOf(e.pieces);
  });
  const before: Entry[] = [];
  const after: Entry[] = [];
  for (const e of entries) {
    if (e === inside) continue;
    const isBefore = e.pieces.length > 0 ? cmp(lastEnd(e), at) <= 0 : cmp(e.start, at) < 0;
    (isBefore ? before : after).push(e);
  }
  const placed = fromParts(
    x,
    layAround(tl, at, x.estimateMinutes, clockDayFrom(x, at)),
    x.change,
    ctx,
    {
      pieces: [],
      start: at,
    },
  );
  let cursor = lastEnd(placed[placed.length - 1] as Entry);
  const out = [...before, ...placed];
  if (inside !== undefined) {
    const head = cutBefore(inside.pieces, at);
    const headMinutes = minutesOf(head);
    out.push({ ...inside, pieces: head, estimateMinutes: headMinutes, change: 'split' });
    const tailBase: Entry = {
      ...inside,
      id: ctx.newId(),
      pieces: [],
      estimateMinutes: inside.estimateMinutes - headMinutes,
      change: 'createdBySplit',
      splitOf: inside.id,
      splitRoot: rootOf(inside),
      stored: null,
    };
    const tail = fromParts(
      tailBase,
      layAround(tl, cursor, tailBase.estimateMinutes, clockDayFrom(tailBase, cursor)),
      'createdBySplit',
      ctx,
    );
    out.push(...tail);
    cursor = lastEnd(tail[tail.length - 1] as Entry);
  }
  out.push(...ripple(tl, after, { cursor, oldEnd: null }, manual(tl.calendar, false), ctx));
  return out;
};

const resizeEnd = (
  tl: Timeline,
  entries: ReadonlyArray<Entry>,
  index: number,
  estimateMinutes: number,
  ctx: ReflowContext,
): Entry[] => {
  const x = entries[index] as Entry;
  const laidMinutes = minutesOf(x.pieces);
  let edited: Entry[];
  if (estimateMinutes <= laidMinutes) {
    edited = [
      { ...x, pieces: firstMinutes(x.pieces, estimateMinutes), estimateMinutes, change: 'edited' },
    ];
  } else {
    const grown = layAround(tl, lastEnd(x), estimateMinutes - laidMinutes, ownClockDay(x));
    edited = fromParts(x, grown, 'edited', ctx, { pieces: x.pieces, start: x.start });
  }
  const cursor = lastEnd(edited[edited.length - 1] as Entry);
  return [
    ...entries.slice(0, index),
    ...edited,
    ...ripple(
      tl,
      entries.slice(index + 1),
      { cursor, oldEnd: lastEnd(x) },
      manual(tl.calendar, true),
      ctx,
    ),
  ];
};

const relayout = (
  tl: Timeline,
  entries: ReadonlyArray<Entry>,
  index: number,
  ctx: ReflowContext,
): Entry[] => {
  const x = entries[index] as Entry;
  // Never back over the allocation before it: its start may lie before its first piece (an
  // ordinary start in the evening), where the one before may now run by the clock.
  const prev = entries
    .slice(0, index)
    .filter((e) => !e.fixed)
    .at(-1);
  const from = prev === undefined ? x.start : later(x.start, lastEnd(prev));
  // Stored from where it is laid out: a by-clock start day is the day the layout starts on, and
  // the midnight rule (D-03) reads the stored start.
  const edited = fromParts(
    { ...x, change: 'edited' },
    layAround(tl, from, x.estimateMinutes, clockDayFrom(x, from)),
    'edited',
    ctx,
    { pieces: [], start: from },
  );
  const cursor = lastEnd(edited[edited.length - 1] as Entry);
  return [
    ...entries.slice(0, index),
    ...edited,
    ...ripple(
      tl,
      entries.slice(index + 1),
      { cursor, oldEnd: lastEnd(x) },
      manual(tl.calendar, true),
      ctx,
    ),
  ];
};

const remove = (
  tl: Timeline,
  entries: ReadonlyArray<Entry>,
  index: number,
  ctx: ReflowContext,
): Entry[] => {
  const x = entries[index] as Entry;
  return [
    ...entries.slice(0, index),
    ...ripple(
      tl,
      entries.slice(index + 1),
      { cursor: firstStart(x), oldEnd: lastEnd(x) },
      manual(tl.calendar, true),
      ctx,
    ),
  ];
};

const recalculate = (
  tl: Timeline,
  entries: ReadonlyArray<Entry>,
  before: WorkCalendar,
  floorDate: IsoDate,
  ctx: ReflowContext,
): Entry[] => {
  const floor: Instant = { date: floorDate, minute: 0 };
  const out: Entry[] = [];
  let cursor = floor;
  let oldEnd: Instant | null = null;
  let i = 0;
  for (; i < entries.length; i++) {
    const e = entries[i] as Entry;
    if (e.fixed) {
      out.push(e);
      continue;
    }
    const past = e.pieces.filter((p) => p.date < floorDate);
    const wholePast =
      e.pieces.length > 0 ? past.length === e.pieces.length : e.start.date < floorDate;
    if (wholePast) {
      out.push(e);
    } else if (past.length > 0) {
      // Straddles the floor: the past part is kept as stored, the rest laid out from the floor.
      const rest = layAround(tl, floor, e.estimateMinutes - minutesOf(past), ownClockDay(e));
      out.push(...fromParts(e, rest, 'reflowed', ctx, { pieces: past, start: e.start }));
    } else break;
    oldEnd = lastEnd(e);
    cursor = lastEnd(out[out.length - 1] as Entry);
  }
  const mode: RippleMode = {
    pull: true,
    relayoutAll: true,
    floor,
    contiguity: withoutEmploymentEnd(before),
    moved: 'reflowed',
  };
  return [...out, ...ripple(tl, entries.slice(i), { cursor, oldEnd }, mode, ctx)];
};

// ---------------------------------------------------------------------------------------------
// Join (D-20, AC-23)

/** Pieces in time order, those that meet on the same day merged: the time they cover. */
const covered = (pieces: ReadonlyArray<DayPiece>): DayPiece[] => {
  const sorted = [...pieces].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.startsAtMinute - b.startsAtMinute,
  );
  const out: DayPiece[] = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (last && last.date === p.date && last.endsAtMinute >= p.startsAtMinute) {
      out[out.length - 1] = { ...last, endsAtMinute: Math.max(last.endsAtMinute, p.endsAtMinute) };
    } else out.push(p);
  }
  return out;
};

/**
 * `prev` taking `next` (D-20): `next`'s estimate laid out from `prev`'s end (from the floor when
 * that end lies before it), so the joined allocation runs from `prev`'s start through any gap
 * between them. Only fixed blocks could cut it; none lie between neighbours, so normally one entry.
 * One day each (D-22): `prev` keeps only what lands on its own last day; what runs past it stays
 * with `next` (same id, from the next day it has time on), and `whole` is false: `next` is not
 * joined away.
 */
const joinPair = (
  tl: Timeline,
  prev: Entry,
  next: Entry,
  floor: Instant | null,
  ctx: ReflowContext,
): { readonly entries: Entry[]; readonly whole: boolean } => {
  const end = lastEnd(prev);
  const from = floor !== null ? later(end, floor) : end;
  const prevUnplaced = Math.max(0, prev.estimateMinutes - minutesOf(prev.pieces));
  const change: ReflowChange = prev.stored === null ? prev.change : 'joined';
  const [kept, ...rest] = fromParts(
    prev,
    layAround(tl, from, next.estimateMinutes, ownClockDay(prev)),
    change,
    ctx,
    { pieces: prev.pieces, start: prev.start },
  );
  if (kept === undefined) return { entries: [], whole: true };
  // One day each (D-22): `prev` takes only what lands on its own last day; the rest stays with
  // `next`, which keeps its id and starts on the next day it has time on.
  const day = end.date;
  const onDay = kept.pieces.filter((p) => p.date <= day);
  const after = kept.pieces.filter((p) => p.date > day);
  const prevStored = prev.joinedFrom ?? prev.stored?.pieces ?? [];
  if (after.length === 0) {
    const joinedFrom = [...prevStored, ...(next.stored?.pieces ?? [])];
    return {
      entries: [
        { ...kept, estimateMinutes: kept.estimateMinutes + prevUnplaced, joinedFrom },
        ...rest,
      ],
      whole: true,
    };
  }
  const onDayMinutes = minutesOf(onDay);
  const joinedFrom = [...prevStored, ...(next.stored?.pieces ?? []).filter((p) => p.date <= day)];
  const keptDay: Entry = {
    ...kept,
    pieces: onDay,
    estimateMinutes: onDayMinutes + prevUnplaced,
    joinedFrom,
  };
  const left: Entry = {
    ...next,
    start: firstStart({ start: next.start, pieces: after }),
    pieces: after,
    estimateMinutes: kept.estimateMinutes - onDayMinutes,
    change: next.stored !== null && next.change === 'unchanged' ? 'shifted' : next.change,
  };
  return { entries: [keptDay, left, ...rest], whole: false };
};

/**
 * Joins neighbouring parts of one split along `entries` (time order), D-20. Returns the queue after
 * it and the stored allocations that went, each with the one it joined.
 */
const joinNeighbours = (
  tl: Timeline,
  entries: ReadonlyArray<Entry>,
  floor: Instant | null,
  ctx: ReflowContext,
  before: ReadonlyArray<QueuedAllocation>,
): { readonly entries: Entry[]; readonly joined: Array<{ id: string; into: string }> } => {
  /**
   * Whether `prev` and `next` meet (D-20 as amended 2026-12-11): on one day, and either touching
   * or with only time between them that another allocation held before this save and left (a
   * removed or moved one, S-6). Time free before the save keeps them apart, and so does a part's
   * own old place (a part dragged away from its sibling stays where it was dropped).
   */
  const meet = (prev: Entry, next: Entry): boolean => {
    const end = lastEnd(prev);
    const start = firstStart(next);
    if (end.date !== start.date) return false;
    if (cmp(end, start) === 0) return true;
    const vacated = before
      .filter((q) => q.id !== prev.id && q.id !== next.id)
      .flatMap((q) => q.pieces);
    const withVacated: Timeline = {
      calendar: tl.calendar,
      obstacles: indexPieces([...[...tl.obstacles.values()].flat(), ...vacated]),
    };
    return next.byClock
      ? !hasFreeClockTimeBetween(withVacated, end, start)
      : !hasFreeTimeBetween(tl.calendar, withVacated, end, start);
  };
  const out: Entry[] = [];
  const joined: Array<{ id: string; into: string }> = [];
  for (const e of entries) {
    const prev = out[out.length - 1];
    const beforeFloor =
      floor !== null &&
      (e.pieces.length > 0 ? e.pieces.some((p) => p.date < floor.date) : e.start.date < floor.date);
    if (
      prev === undefined ||
      prev.fixed ||
      e.fixed ||
      beforeFloor ||
      prev.id === e.id ||
      rootOf(prev) !== rootOf(e) ||
      !meet(prev, e)
    ) {
      out.push(e);
      continue;
    }
    out.pop();
    const pair = joinPair(tl, prev, e, floor, ctx);
    out.push(...pair.entries);
    if (pair.whole && e.stored !== null) joined.push({ id: e.id, into: prev.id });
  }
  return { entries: out, joined };
};

// ---------------------------------------------------------------------------------------------
// One day each (D-22, AC-25)

/**
 * Cuts every allocation with pieces on more than one day into one allocation per day (D-22). The
 * first keeps its id and start; any estimate no working time took stays with the last part. Fixed
 * blocks are never cut, nor, under a floor, an allocation with a piece before it.
 */
const cutIntoDays = (
  entries: ReadonlyArray<Entry>,
  floor: Instant | null,
  ctx: ReflowContext,
): Entry[] =>
  entries.flatMap((e): Entry[] => {
    if (e.fixed || e.pieces.length < 2) return [e];
    if (floor !== null && e.pieces.some((p) => p.date < floor.date)) return [e];
    const unplaced = Math.max(0, e.estimateMinutes - minutesOf(e.pieces));
    const past = touchesPast(e, ctx.today);
    const last = e.pieces.length - 1;
    const minutesOfPiece = (p: DayPiece, i: number) =>
      p.endsAtMinute - p.startsAtMinute + (i === last ? unplaced : 0);
    const [head, ...rest] = e.pieces as [DayPiece, ...DayPiece[]];
    const own: Entry = {
      ...e,
      pieces: [head],
      estimateMinutes: minutesOfPiece(head, 0),
      change:
        e.change === 'inserted' ||
        e.change === 'edited' ||
        e.change === 'createdBySplit' ||
        e.change === 'joined'
          ? e.change
          : 'split',
      cutTouchesPast: past,
    };
    const splitOf = e.splitOf ?? e.id;
    const parts: Entry[] = rest.map((p, i) => ({
      ...e,
      id: ctx.newId(),
      start: { date: p.date, minute: p.startsAtMinute },
      pieces: [p],
      estimateMinutes: minutesOfPiece(p, i + 1),
      change: 'createdBySplit',
      splitOf,
      splitRoot: rootOf(e),
      stored: null,
      joinedFrom: undefined,
      cutTouchesPast: past,
    }));
    return [own, ...parts];
  });

// ---------------------------------------------------------------------------------------------
// Report

const touchesPast = (e: Entry, today: IsoDate): boolean => {
  if (e.cutTouchesPast !== undefined) return e.cutTouchesPast;
  if (e.change === 'unchanged') return false;
  const pastOf = (pieces: ReadonlyArray<DayPiece>) => pieces.filter((p) => p.date < today);
  const s = e.stored;
  if (s === null) return e.start.date < today || pastOf(e.pieces).length > 0;
  const startMoved = cmp(s.start, e.start) !== 0;
  // A join changes the past only where the time its parts covered changes (D-20).
  const was = e.joinedFrom === undefined ? s.pieces : covered(e.joinedFrom);
  const now = e.joinedFrom === undefined ? e.pieces : covered(e.pieces);
  return (
    !samePieces(pastOf(was), pastOf(now)) ||
    (startMoved && (s.start.date < today || e.start.date < today))
  );
};

const report = (e: Entry, ctx: ReflowContext): ReflowedAllocation => {
  const limits = {
    employmentEnd: ctx.calendar.terms.employmentEnd,
    projectCloseDate: e.projectCloseDate,
  };
  const pieces = e.pieces.map((p) => flagPiece(p, limits));
  return {
    id: e.id,
    projectId: e.projectId,
    title: e.title,
    start: e.start,
    estimateMinutes: e.estimateMinutes,
    pieces,
    end: lastEnd(e),
    unplacedMinutes: Math.max(0, e.estimateMinutes - minutesOf(e.pieces)),
    change: e.change,
    splitOf: e.splitOf,
    splitRoot: e.splitRoot,
    byClock: e.byClock,
    fixed: e.fixed,
    touchesPast: touchesPast(e, ctx.today),
    overflow: {
      pastEmploymentEnd: pieces.some((p) => p.pastEmploymentEnd),
      pastProjectClose: pieces.some((p) => p.pastProjectClose),
    },
  };
};

const targetOf = (op: ReflowOperation): string | null =>
  op.kind === 'move' || op.kind === 'resizeEnd' || op.kind === 'relayout' || op.kind === 'remove'
    ? op.id
    : null;

/**
 * Applies `operation` to the person's work allocations `queue` (non-overlapping, any order) and
 * returns the whole queue after it, each allocation reporting what happened to it. An id the queue
 * does not hold is a defect (RangeError). Whether the operation is allowed at all (project open at
 * the start, permissions, steps of 15 minutes) is the aggregate's to decide before calling this.
 */
export const reflow = (
  queue: ReadonlyArray<QueuedAllocation>,
  operation: ReflowOperation,
  ctx: ReflowContext,
): ReflowResult => {
  const targetId = targetOf(operation);
  const targets = new Set<string>(
    targetId === null
      ? []
      : [targetId, ...(operation.kind === 'remove' ? (operation.also ?? []) : [])],
  );
  const entries = queue
    .map((q) => fromStored(q, ctx.today, targets))
    .sort((a, b) => cmp(firstStart(a), firstStart(b)));
  const index = targetId === null ? -1 : entries.findIndex((e) => e.id === targetId);
  if (targetId !== null && index < 0) {
    throw new RangeError(`allocation ${targetId} is not in the queue`);
  }
  const tl: Timeline = {
    calendar: withoutEmploymentEnd(ctx.calendar),
    obstacles: indexObstacles(entries.filter((e) => e.fixed)),
  };

  let next: Entry[];
  const removed: Array<ReflowResult['removed'][number]> = [];
  switch (operation.kind) {
    case 'insert': {
      const x: Entry = {
        ...operation.allocation,
        pieces: [],
        change: 'inserted',
        byClock: operation.allocation.byClock ?? false,
        splitOf: null,
        splitRoot: null,
        fixed: false,
        stored: null,
      };
      next = insertAt(tl, entries, x, ctx);
      break;
    }
    case 'move': {
      const x = entries[index] as Entry;
      const moved: Entry = { ...x, start: operation.start, pieces: [], change: 'edited' };
      next = insertAt(tl, [...entries.slice(0, index), ...entries.slice(index + 1)], moved, ctx);
      break;
    }
    case 'resizeEnd':
      next = resizeEnd(tl, entries, index, operation.estimateMinutes, ctx);
      break;
    case 'relayout':
      next = relayout(tl, entries, index, ctx);
      break;
    case 'remove': {
      for (const id of operation.also ?? []) {
        if (!entries.some((e) => e.id === id)) {
          throw new RangeError(`allocation ${id} is not in the queue`);
        }
      }
      // In time order, each from where the earlier removals left it (D-21).
      next = entries;
      for (const x of entries.filter((e) => targets.has(e.id))) {
        const stored = x.stored ?? x;
        removed.push({
          id: x.id,
          touchesPast:
            stored.start.date < ctx.today || stored.pieces.some((p) => p.date < ctx.today),
        });
        next = remove(
          tl,
          next,
          next.findIndex((e) => e.id === x.id),
          ctx,
        );
      }
      break;
    }
    case 'recalculate':
      next = recalculate(tl, entries, operation.before, operation.floor, ctx);
      break;
  }

  const floor: Instant | null =
    operation.kind === 'recalculate' ? { date: operation.floor, minute: 0 } : null;
  const after = joinNeighbours(
    tl,
    next.sort((a, b) => cmp(firstStart(a), firstStart(b))),
    floor,
    ctx,
    queue,
  );
  const result = cutIntoDays(after.entries, floor, ctx).map((e) => report(e, ctx));
  // A part that went in a join touches the past as far as the join does.
  const joined = after.joined.map((j) => ({
    ...j,
    touchesPast: result.find((a) => a.id === j.into)?.touchesPast ?? false,
  }));
  return {
    queue: result,
    removed,
    joined,
    touchesPast:
      result.some((a) => a.touchesPast) ||
      removed.some((r) => r.touchesPast) ||
      joined.some((j) => j.touchesPast),
  };
};
