import { Option } from 'effect';
import { addDays, type IsoDate } from './capacity';
import {
  type DayPiece,
  type FlaggedPiece,
  flagPiece,
  type Instant,
  layout,
  runAround,
} from './layout';
import { type WorkCalendar, withoutEmploymentEnd, workingSlotOn } from './work-calendar';
import { freeSpans } from './working-hours';

/**
 * Reflow of one person's queue (schedule-effort-allocations ADR-0001, BRIEF D-04–D-08, D-10, D-17;
 * AC-03–AC-05, AC-07, AC-08, AC-10). Pure and synchronous: the gesture outcome table calls it once
 * per step (T10). Rules fixed here, beyond the ADR (T04 notes, ADR-0001 «Rulings after acceptance»):
 *
 * - **Settle** (planner-tracker D-04, D-05; replaces the gap, push and pull rules): every allocation
 *   either follows the one before it (`follows`) or is anchored (`anchor`). After any operation the
 *   queue is laid out in order: a follower at the previous one's end, an anchored one at
 *   `max(anchor, previous end)`. So pushed work returns to its anchor when the time frees up, and
 *   followers move both ways. One already in place keeps its stored layout.
 * - **Leaving hands the place on**: when an allocation is removed or moved away, the one that
 *   followed it takes its anchor and whether it followed (`leave`).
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
 *   piece before the floor is never joined away: events never rewrite the past. Only parts in the
 *   same mode that touch on the clock or follow join (planner-tracker D-13, amending D-02): the
 *   later part follows the earlier one, or no free clock time lies between them (24:00 touches
 *   00:00 of the next day). A night, a weekend or leave between parts that do not follow keeps
 *   them apart, so a day edited on its own stays apart. A part with free time before it stays
 *   until the earlier one grows into it; S-6 (A1 → X → A2, X moved away) joins because A2 takes
 *   X's place and follows (`leave`).
 * - **One booking** (planner-tracker D-01): an allocation keeps every day piece its layout gives
 *   it, past midnight and onto later days; only a fixed block or a split cuts it. A detach
 *   (planner-tracker D-03, D-11) takes the run of a day: its piece and the pieces glued to it
 *   through midnight.
 * - **By the clock** (overtime BRIEF D-01–D-03, defaults; AC-05–AC-09): an allocation carries its
 *   layout mode (`byClock`), and every layout of it uses its own mode: laid out afresh from a start
 *   (insert, move, push, pull, a split's later part, an event) or grown or joined from its own end,
 *   it runs in clock time, past 24:00 on from 00:00 of the next open day (D-09). «At the end» of
 *   the work before it (follows, a join) is judged in its own time: clock time for by-clock work,
 *   working time for ordinary work, so an evening block that does not touch the work before it is
 *   anchored. Parts of a split by-clock allocation are by the clock, the later one from the end of
 *   what split it; a join keeps the mode of the part that stays.
 * - **Relayout** (`relayout`, a mode change): the allocation is laid out again from its start (or
 *   the end of the one before it, if later, which then becomes its start) with its own mode and
 *   estimate; the queue behind settles as for a resize.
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
  /**
   * Where it was put (planner-tracker D-04): the queue may push it later and brings it back, never
   * earlier. Null or left out for data stored before anchors: its start, `follows` inferred.
   */
  readonly anchor?: Instant | null;
  /**
   * Follows the allocation before it in the queue (planner-tracker D-05): starts at its end, both
   * ways. Left out for data stored before anchors (inferred from contact with the one before).
   */
  readonly follows?: boolean;
}

/** A new allocation to insert: no layout yet; the insert sets its anchor and `follows`. */
export type NewAllocation = Omit<QueuedAllocation, 'pieces' | 'splitRoot' | 'anchor' | 'follows'>;

export type ReflowOperation =
  | { readonly kind: 'insert'; readonly allocation: NewAllocation }
  | { readonly kind: 'move'; readonly id: string; readonly start: Instant }
  /**
   * Detaches the run of `id` around `date` (its piece there and the pieces glued to it through
   * midnight; planner-tracker D-03, D-11, AC-08, AC-27) and inserts it at `start` like a move: it
   * splits what it lands inside and pushes what follows. `estimateMinutes` (default: the run's
   * minutes) and `byClock` (default: `id`'s mode) are the detached part's (D-12: a resize, the
   * place's mode). The pieces before the run stay with `id`; those after it become a new part of
   * the split where they are. When the run is the first, the detached part keeps the id instead.
   * `id` must have a piece on `date` and pieces outside its run (the aggregate checks it).
   */
  | {
      readonly kind: 'detach';
      readonly id: string;
      readonly date: IsoDate;
      readonly start: Instant;
      readonly estimateMinutes?: number;
      readonly byClock?: boolean;
    }
  | { readonly kind: 'resizeEnd'; readonly id: string; readonly estimateMinutes: number }
  /**
   * Makes `id` follow the allocation before it (planner-tracker D-05), or anchors it at its
   * current start (`follows: false`); the queue then settles.
   */
  | { readonly kind: 'link'; readonly id: string; readonly follows: boolean }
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
  /** Where it was put (planner-tracker D-04); its start is never earlier. */
  readonly anchor: Instant;
  /** Follows the allocation before it (planner-tracker D-05). */
  readonly follows: boolean;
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
  readonly anchor: Instant;
  readonly follows: boolean;
  readonly fixed: boolean;
  /** The stored allocation it continues (same id), null for a new one. */
  readonly stored: QueuedAllocation | null;
  /**
   * A joined entry (D-20): the stored layout of every part it took, its own included, so the past
   * check compares the time they covered rather than one part's pieces.
   */
  readonly joinedFrom?: ReadonlyArray<DayPiece> | undefined;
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
  // Data stored before anchors: anchored at its start; `follows` is inferred in `reflow`.
  anchor: q.anchor ?? q.start,
  follows: q.follows ?? false,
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
    // No fixed block that day (the usual case): the time is free.
    const obstacles = tl.obstacles.get(date);
    if (obstacles === undefined || obstacles.length === 0) return true;
    const busy = obstacles.map((o) => ({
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
    // No fixed block that day (the usual case): the time is free.
    const obstacles = tl.obstacles.get(date);
    if (obstacles === undefined || obstacles.length === 0) return true;
    const busy = obstacles.map((o) => ({
      startMinute: o.startsAtMinute,
      endMinute: o.endsAtMinute,
    }));
    if (freeSpans(within, busy).length > 0) return true;
  }
  return false;
};

/**
 * Free time from `from` to `to` in `e`'s own time (fixed blocks not counted): clock time for a
 * by-clock allocation (overtime), working time for an ordinary one.
 */
const hasFreeTimeIn = (
  e: Pick<Entry, 'byClock'>,
  tl: Timeline,
  from: Instant,
  to: Instant,
): boolean =>
  e.byClock ? hasFreeClockTimeBetween(tl, from, to) : hasFreeTimeBetween(tl.calendar, tl, from, to);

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
    // The rest after a fixed block goes on behind the part before it (planner-tracker D-05).
    anchor: firstStart({ start: part.start, pieces: part.pieces }),
    follows: true,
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
// Settling the queue (planner-tracker D-04, D-05)

interface SettleMode {
  /** `recalculate`: lay every allocation out again over the new calendar. */
  readonly relayoutAll: boolean;
  readonly floor: Instant | null;
  readonly moved: 'shifted' | 'reflowed';
}

const manual: SettleMode = { relayoutAll: false, floor: null, moved: 'shifted' };

/**
 * Lays `entries` (queue order) out where each belongs: a following one at the end of the one
 * before it, an anchored one at `max(anchor, end of the one before)`. One already there keeps its
 * stored layout (only a `recalculate` lays everything out again). Fixed blocks stay and are
 * flowed around. `cursor`: the end of the work before `entries`, null for none.
 */
const settle = (
  tl: Timeline,
  entries: ReadonlyArray<Entry>,
  mode: SettleMode,
  ctx: ReflowContext,
  start: Instant | null = null,
): Entry[] => {
  const out: Entry[] = [];
  let cursor = start;
  for (const b of entries) {
    if (b.fixed) {
      out.push(b);
      continue;
    }
    let target = cursor === null ? b.anchor : b.follows ? cursor : later(b.anchor, cursor);
    if (mode.floor !== null) target = later(target, mode.floor);
    // Already there: at the target, or ordinary work whose first piece is the next working time
    // after it (laying it out again would give the same pieces).
    const first = firstStart(b);
    const there =
      cmp(target, b.start) === 0 ||
      cmp(target, first) === 0 ||
      (!b.byClock && cmp(target, first) < 0 && !hasFreeTimeBetween(tl.calendar, tl, target, first));
    if (!mode.relayoutAll && there && (cursor === null || cmp(firstStart(b), cursor) >= 0)) {
      out.push(b);
      cursor = lastEnd(b);
      continue;
    }
    // Held at the floor while its start lies before it (a by-clock start on leave, laid out like
    // ordinary work): the floor day is one of its later days, the working window.
    const heldAtFloor =
      mode.floor !== null && cmp(target, mode.floor) === 0 && cmp(b.start, mode.floor) < 0;
    const clockDay = heldAtFloor ? null : clockDayFrom(b, target);
    const change = b.change === 'unchanged' ? mode.moved : b.change;
    const moved = fromParts(b, layAround(tl, target, b.estimateMinutes, clockDay), change, ctx);
    out.push(...moved);
    cursor = lastEnd(moved[moved.length - 1] as Entry);
  }
  return out;
};

/**
 * `entries` without the one at `index`, its place handed to the allocation that followed it
 * (planner-tracker D-05): that one takes its anchor and whether it followed, so it moves up to
 * where the one that left started, not to the end of the one before (a split's continuation
 * then meets the part before it and joins, S-6).
 */
const leave = (entries: ReadonlyArray<Entry>, index: number): Entry[] => {
  const x = entries[index] as Entry;
  const rest = [...entries.slice(0, index), ...entries.slice(index + 1)];
  const next = rest.findIndex((e, i) => i >= index && !e.fixed);
  const follower = rest[next];
  if (follower?.follows) {
    rest[next] = { ...follower, anchor: x.anchor, follows: x.follows };
  }
  return rest;
};

/**
 * Whether `x`, put at `at`, starts at the end of the work before it in `before` (queue order): no
 * free time lies between in `x`'s own time (planner-tracker D-05), so ordinary work put at the
 * next morning's start follows work that ended the evening before. The same test as for data
 * stored before anchors.
 */
const startsAtEnd = (
  tl: Timeline,
  before: ReadonlyArray<Entry>,
  x: Pick<Entry, 'byClock'>,
  at: Instant,
): boolean => {
  const prev = before.filter((e) => !e.fixed && e.pieces.length > 0).at(-1);
  if (prev === undefined) return false;
  const end = lastEnd(prev);
  return cmp(end, at) <= 0 && !hasFreeTimeIn(x, tl, end, at);
};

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
  // Put at its start (planner-tracker D-04), following the work it starts at the end of (D-05),
  // the head of what it splits included.
  const splitHead =
    inside === undefined ? [] : [{ ...inside, pieces: cutBefore(inside.pieces, at) }];
  const anchored: Entry = {
    ...x,
    anchor: at,
    follows: startsAtEnd(tl, [...before, ...splitHead], x, at),
  };
  const placed = fromParts(
    anchored,
    layAround(tl, at, x.estimateMinutes, clockDayFrom(x, at)),
    x.change,
    ctx,
    {
      pieces: [],
      start: at,
    },
  );
  const cursor = lastEnd(placed[placed.length - 1] as Entry);
  const out = [...before];
  const tail: Entry[] = [];
  if (inside !== undefined) {
    const head = cutBefore(inside.pieces, at);
    const headMinutes = minutesOf(head);
    out.push({ ...inside, pieces: head, estimateMinutes: headMinutes, change: 'split' });
    // The rest goes on behind what split it (planner-tracker D-05).
    const tailBase: Entry = {
      ...inside,
      id: ctx.newId(),
      pieces: [],
      estimateMinutes: inside.estimateMinutes - headMinutes,
      change: 'createdBySplit',
      splitOf: inside.id,
      splitRoot: rootOf(inside),
      anchor: cursor,
      follows: true,
      stored: null,
    };
    tail.push(
      ...fromParts(
        tailBase,
        layAround(tl, cursor, tailBase.estimateMinutes, clockDayFrom(tailBase, cursor)),
        'createdBySplit',
        ctx,
      ),
    );
  }
  return [...out, ...placed, ...tail, ...after];
};

const detach = (
  tl: Timeline,
  entries: ReadonlyArray<Entry>,
  index: number,
  operation: Extract<ReflowOperation, { kind: 'detach' }>,
  ctx: ReflowContext,
): Entry[] => {
  const x = entries[index] as Entry;
  const run = runAround(x.pieces, operation.date);
  const first = run[0];
  const last = run[run.length - 1];
  if (first === undefined || last === undefined || run.length === x.pieces.length) {
    throw new RangeError(
      `allocation ${x.id} has nothing to keep besides its run on ${operation.date}`,
    );
  }
  const { start } = operation;
  const head = x.pieces.filter((p) => p.date < first.date);
  const tail = x.pieces.filter((p) => p.date > last.date);
  const minutes = operation.estimateMinutes ?? minutesOf(run);
  const byClock = operation.byClock ?? x.byClock;
  const splitOf = x.splitOf ?? x.id;
  const part = (pieces: ReadonlyArray<DayPiece>): Entry => ({
    ...x,
    id: ctx.newId(),
    start: firstStart({ start: x.start, pieces }),
    pieces,
    estimateMinutes: minutesOf(pieces),
    change: 'createdBySplit',
    splitOf,
    splitRoot: rootOf(x),
    anchor: firstStart({ start: x.start, pieces }),
    follows: false,
    stored: null,
    joinedFrom: undefined,
  });
  // Minutes the layout found no time for go with the last part, unless the run's estimate is set.
  const unplaced = Math.max(0, x.estimateMinutes - minutesOf(x.pieces));
  const kept: Entry[] = [];
  let detached: Entry;
  if (head.length > 0) {
    kept.push({ ...x, pieces: head, estimateMinutes: minutesOf(head), change: 'split' });
    detached = { ...part([]), start, estimateMinutes: minutes, byClock };
  } else {
    // The first run: the detached part keeps the id, like a move of that run alone.
    detached = { ...x, start, pieces: [], estimateMinutes: minutes, byClock, change: 'edited' };
  }
  if (tail.length > 0) {
    const t = part(tail);
    kept.push({ ...t, estimateMinutes: t.estimateMinutes + unplaced });
  } else if (operation.estimateMinutes === undefined) {
    detached = { ...detached, estimateMinutes: detached.estimateMinutes + unplaced };
  }
  const rest = [...entries.slice(0, index), ...kept, ...entries.slice(index + 1)].sort((a, b) =>
    cmp(firstStart(a), firstStart(b)),
  );
  return insertAt(tl, rest, detached, ctx);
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
  return [...entries.slice(0, index), ...edited, ...entries.slice(index + 1)];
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
  // Following is judged again in the new mode (planner-tracker D-05, D-12): ordinary work at the
  // next morning that turns by the clock no longer starts at the evening end of the one before,
  // so it is anchored where it is instead of being pulled into the night.
  const follows = x.follows && prev !== undefined && !hasFreeTimeIn(x, tl, lastEnd(prev), from);
  // Stored from where it is laid out: a by-clock start day is the day the layout starts on, and
  // the midnight rule (D-03) reads the stored start.
  const edited = fromParts(
    { ...x, change: 'edited', follows, anchor: follows ? x.anchor : from },
    layAround(tl, from, x.estimateMinutes, clockDayFrom(x, from)),
    'edited',
    ctx,
    { pieces: [], start: from },
  );
  return [...entries.slice(0, index), ...edited, ...entries.slice(index + 1)];
};

const recalculate = (
  tl: Timeline,
  entries: ReadonlyArray<Entry>,
  floorDate: IsoDate,
  ctx: ReflowContext,
): Entry[] => {
  const floor: Instant = { date: floorDate, minute: 0 };
  const out: Entry[] = [];
  let cursor = floor;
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
    cursor = lastEnd(out[out.length - 1] as Entry);
  }
  const mode: SettleMode = { relayoutAll: true, floor, moved: 'reflowed' };
  return [...out, ...settle(tl, entries.slice(i), mode, ctx, cursor)];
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
 * `prev` taking `next` (D-20, planner-tracker D-02): `next`'s estimate laid out from `prev`'s end
 * (from the floor when that end lies before it), so the joined allocation runs from `prev`'s start
 * over every day it reaches. Only fixed blocks could cut it; none lie between neighbours, so
 * normally one entry.
 */
const joinPair = (
  tl: Timeline,
  prev: Entry,
  next: Entry,
  floor: Instant | null,
  ctx: ReflowContext,
): Entry[] => {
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
  if (kept === undefined) return [];
  const joinedFrom = [
    ...(prev.joinedFrom ?? prev.stored?.pieces ?? []),
    ...(next.stored?.pieces ?? []),
  ];
  return [{ ...kept, estimateMinutes: kept.estimateMinutes + prevUnplaced, joinedFrom }, ...rest];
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
): { readonly entries: Entry[]; readonly joined: Array<{ id: string; into: string }> } => {
  /**
   * Whether `prev` and `next` meet (planner-tracker D-13): in the same mode, `next` follows `prev`
   * or no free clock time lies between them (24:00 touches 00:00 of the next day). Free time, a
   * night or a weekend between parts that do not follow keeps them apart, so a part dragged away
   * from its sibling, or a day edited on its own, stays where it was put (it is anchored there).
   */
  const meet = (prev: Entry, next: Entry): boolean => {
    if (prev.byClock !== next.byClock) return false;
    if (next.follows) return true;
    const end = lastEnd(prev);
    const start = firstStart(next);
    if (cmp(end, start) >= 0) return true;
    return !hasFreeClockTimeBetween(tl, end, start);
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
    out.push(...joinPair(tl, prev, e, floor, ctx));
    if (e.stored !== null) joined.push({ id: e.id, into: prev.id });
  }
  return { entries: out, joined };
};

// ---------------------------------------------------------------------------------------------
// Report

const touchesPast = (e: Entry, today: IsoDate): boolean => {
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
    anchor: e.anchor,
    follows: e.follows,
    fixed: e.fixed,
    touchesPast: touchesPast(e, ctx.today),
    overflow: {
      pastEmploymentEnd: pieces.some((p) => p.pastEmploymentEnd),
      pastProjectClose: pieces.some((p) => p.pastProjectClose),
    },
  };
};

const targetOf = (op: ReflowOperation): string | null =>
  op.kind === 'move' ||
  op.kind === 'detach' ||
  op.kind === 'link' ||
  op.kind === 'resizeEnd' ||
  op.kind === 'relayout' ||
  op.kind === 'remove'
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
  // Data stored before anchors (planner-tracker D-05): it follows the work before it when no free
  // time lies between them in its own time, as the old contiguous chain did; else it is anchored.
  // Judged on the calendar the stored layouts were made on (a `recalculate`'s `before`).
  const storedOn: Timeline =
    operation.kind === 'recalculate'
      ? { calendar: withoutEmploymentEnd(operation.before), obstacles: tl.obstacles }
      : tl;
  for (let i = 0, prev: Entry | undefined; i < entries.length; i++) {
    const e = entries[i] as Entry;
    if (e.fixed) continue;
    if (e.stored !== null && (e.stored.anchor ?? null) === null && e.stored.follows === undefined) {
      const follows =
        prev !== undefined &&
        cmp(lastEnd(prev), firstStart(e)) <= 0 &&
        !hasFreeTimeIn(e, storedOn, lastEnd(prev), firstStart(e));
      entries[i] = { ...e, follows };
    }
    prev = entries[i];
  }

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
        anchor: operation.allocation.start,
        follows: false,
        fixed: false,
        stored: null,
      };
      next = insertAt(tl, entries, x, ctx);
      break;
    }
    case 'move': {
      const x = entries[index] as Entry;
      const moved: Entry = { ...x, start: operation.start, pieces: [], change: 'edited' };
      // The queue closes up behind it first, so whether it lands at the end of other work is
      // judged where that work now is (planner-tracker D-05).
      next = insertAt(tl, settle(tl, leave(entries, index), manual, ctx), moved, ctx);
      break;
    }
    case 'detach':
      next = detach(tl, entries, index, operation, ctx);
      break;
    case 'link': {
      const x = entries[index] as Entry;
      const linked: Entry = {
        ...x,
        follows: operation.follows,
        anchor: operation.follows ? x.anchor : firstStart(x),
        change: 'edited',
      };
      next = [...entries.slice(0, index), linked, ...entries.slice(index + 1)];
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
        next = leave(
          next,
          next.findIndex((e) => e.id === x.id),
        );
      }
      break;
    }
    case 'recalculate':
      next = recalculate(tl, entries, operation.floor, ctx);
      break;
  }
  if (operation.kind !== 'recalculate') next = settle(tl, next, manual, ctx);
  // A stored allocation that ends up exactly as stored (moved away and back within this save) is
  // unchanged: no write, no history.
  next = next.map((e) => {
    const s = e.stored;
    if (
      s === null ||
      (e.change !== 'shifted' && e.change !== 'reflowed') ||
      e.estimateMinutes !== s.estimateMinutes ||
      !samePieces(e.pieces, s.pieces) ||
      (!e.follows && cmp(e.anchor, s.anchor ?? s.start) !== 0) ||
      (s.follows !== undefined && e.follows !== s.follows)
    ) {
      return e;
    }
    return fromStored(s, ctx.today, targets);
  });

  const floor: Instant | null =
    operation.kind === 'recalculate' ? { date: operation.floor, minute: 0 } : null;
  const after = joinNeighbours(
    tl,
    next.sort((a, b) => cmp(firstStart(a), firstStart(b))),
    floor,
    ctx,
  );
  const result = after.entries.map((e) => report(e, ctx));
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
