import type {
  AllocationHistoryEntry,
  AllocationSegment,
  ChangeKind,
  HistorySpan,
} from '@arv/contracts/scheduling';
import {
  changedAtText,
  clockText,
  estimateText,
  firstName,
  intervalText,
  weekdayDate,
} from './allocation';
import { dayMonth } from './board';

// The allocation history panel's model (T42, US-05, flow 7; schedule-effort-allocations T21): what
// its loader answers and how each entry reads — who, when, why it moved, and the work's start, end,
// estimate and title before → after (AC-16). Leave keeps its whole days, and leave the viewer may
// not see the type of reads «Away» (AC-29).

/** An entry as the loader sends it: `createdAt` as an ISO string. */
export type HistoryEntry = Omit<AllocationHistoryEntry, 'createdAt'> & {
  readonly createdAt: string;
};

/** What the history loader answers the panel: the entries newest first, or why there are none. */
export type HistoryResult =
  | { readonly kind: 'list'; readonly entries: ReadonlyArray<HistoryEntry> }
  | { readonly kind: 'error'; readonly message: string };

export const HISTORY_MESSAGE = {
  forbidden: 'You lack the permission to see the allocation history.',
  gone: 'This allocation no longer exists.',
  failed: 'Could not load the history. Try again.',
  empty: 'No changes in the last 12 months.',
  redacted: 'Leave details are hidden for your role.',
  covers: 'History covers the last 12 months.',
} as const;

export const KIND_LABEL: Record<ChangeKind, string> = {
  created: 'Created',
  imported: 'Imported',
  changed: 'Changed',
  split: 'Split',
  shifted: 'Moved',
  reflowed: 'Reflowed',
  trimmed: 'Trimmed',
  joined: 'Joined',
  removed: 'Removed',
};

/** How a value reads in the diff: dropped, untouched, or what the change made. */
export type SegmentTone = 'gone' | 'same' | 'new';
export type SegmentView = { readonly text: string; readonly tone: SegmentTone };

/** One line of a work allocation's before → after: its start, end, estimate or title. */
export type SpanField = {
  readonly label: 'Start' | 'End' | 'Estimate' | 'Title';
  readonly before: string;
  readonly after: string;
  readonly changed: boolean;
};

export type EntryView = {
  readonly id: string;
  readonly kind: ChangeKind;
  readonly label: string;
  readonly who: string;
  readonly when: string;
  /** Why the allocation changed when someone else's action or an event did it. */
  readonly note: string | null;
  readonly effectiveFrom: string | null;
  /** A work allocation: start, end, estimate and title before → after; null for leave. */
  readonly span: ReadonlyArray<SpanField> | null;
  /** Leave: its whole days before → after. */
  readonly before: ReadonlyArray<SegmentView>;
  readonly after: ReadonlyArray<SegmentView>;
};

/** Leave whose type the viewer may not see: no project, only «away» (AC-29). */
export const isRedacted = (entry: Pick<HistoryEntry, 'away' | 'project'>) =>
  entry.away && entry.project === null;

/** «09:00–13:00», «Full days» for visible leave, «Away» for hidden leave. */
function timeLabel(segment: AllocationSegment, redacted: boolean): string {
  if (segment.startsAtMinute === null || segment.endsAtMinute === null) {
    return redacted ? 'Away' : 'Full days';
  }
  return intervalText(segment.startsAtMinute, segment.endsAtMinute);
}

/** «1 Oct–30 Nov · 09:00–13:00». */
export const segmentText = (segment: AllocationSegment, redacted: boolean) =>
  `${dayMonth(segment.startsOn)}–${dayMonth(segment.endsOn)} · ${timeLabel(segment, redacted)}`;

const sameSegment = (a: AllocationSegment, b: AllocationSegment) =>
  a.startsOn === b.startsOn &&
  a.endsOn === b.endsOn &&
  a.startsAtMinute === b.startsAtMinute &&
  a.endsAtMinute === b.endsAtMinute;

const NOTHING: ReadonlyArray<SegmentView> = [{ text: '—', tone: 'same' }];
const NONE = '—';

/** «Mon 16 Nov, 10:00». */
export const historyInstantText = ({ date, minute }: HistorySpan['startsAt']) =>
  `${weekdayDate(date)}, ${clockText(Math.round(minute))}`;

/**
 * A work allocation's start, end, estimate and title before → after (T21, AC-16), each marked when
 * the change touched it. The title line shows only when either side has one.
 */
export function spanFields(
  before: HistorySpan | null,
  after: HistorySpan | null,
): ReadonlyArray<SpanField> | null {
  if (before === null && after === null) return null;
  const field = (
    label: SpanField['label'],
    read: (span: HistorySpan) => string | null,
  ): SpanField => {
    const was = before === null ? NONE : (read(before) ?? NONE);
    const now = after === null ? NONE : (read(after) ?? NONE);
    return { label, before: was, after: now, changed: was !== now };
  };
  const fields = [
    field('Start', (s) => historyInstantText(s.startsAt)),
    field('End', (s) => historyInstantText(s.endsAt)),
    field('Estimate', (s) => estimateText(s.estimateMinutes)),
  ];
  return before?.title || after?.title ? [...fields, field('Title', (s) => s.title)] : fields;
}

/**
 * Why an allocation changed when the user named is not the one who edited it (BRIEF §3 «History»,
 * D-06, D-07, D-17): an allocation they placed inside it split it, their change to another
 * allocation moved it, a holiday, leave or working hours change moved it, a project close or an
 * employment end cut its estimate; or who imported it.
 */
function noteFor(entry: HistoryEntry): string | null {
  const who = firstName(entry.changedBy.name);
  if (entry.splitOf !== null) {
    return `Split off from ${splitOriginName(entry)} by an allocation ${who} placed inside it`;
  }
  if (entry.joinedInto !== null) {
    return `Joined into the part of ${splitOriginName(entry)} before it, after ${who}'s change`;
  }
  switch (entry.changeKind) {
    case 'split':
      return `Split by an allocation ${who} placed inside it`;
    case 'joined':
      return `Joined with the next part of the same split after ${who}'s change`;
    case 'shifted':
      return `Moved by ${who}'s change to another allocation`;
    case 'reflowed':
      return `Moved by a holiday, leave or working hours change by ${who}`;
    case 'trimmed':
      return entry.project
        ? `Trimmed at ${entry.project.name}'s close or the employment end, set by ${who}`
        : `Trimmed at the project close or the employment end, set by ${who}`;
    case 'imported':
      return `Imported by ${who} in the one-time import`;
    default:
      return null;
  }
}

/** The badge of a part a split made: «Split off» rather than a plain «Created» (D-06). */
export const SPLIT_OFF_LABEL = 'Split off';

/** The badge of a part a join took: «Joined» rather than a plain «Removed» (D-20, AC-23). */
export const JOINED_AWAY_LABEL = 'Joined';

/**
 * The allocation a part was split off from, as the panel names it (owner ruling 2026-11-29): a part
 * keeps its origin's project and title, so the entry's own name them — «Atlas CRM · Discovery»,
 * the project alone without a title.
 */
function splitOriginName(entry: HistoryEntry): string {
  const project = entry.project?.name ?? 'another allocation';
  // A part a join took has no after: its before names it.
  const title = entry.afterSpan?.title ?? entry.beforeSpan?.title;
  return title ? `${project} · ${title}` : project;
}

/** One entry as the panel shows it (AC-16). */
export function entryView(entry: HistoryEntry): EntryView {
  const redacted = isRedacted(entry);
  const before = entry.before ?? [];
  const after = entry.after ?? [];
  const span = spanFields(entry.beforeSpan, entry.afterSpan);
  // A work allocation's span says from when; leave reads from its first day.
  const effectiveFrom = span === null ? (entry.effectiveFrom ?? after[0]?.startsOn ?? null) : null;
  return {
    id: entry.id,
    kind: entry.changeKind,
    label:
      entry.splitOf !== null
        ? SPLIT_OFF_LABEL
        : entry.joinedInto !== null
          ? JOINED_AWAY_LABEL
          : KIND_LABEL[entry.changeKind],
    who: entry.changedBy.name,
    when: changedAtText(entry.createdAt),
    note: noteFor(entry),
    effectiveFrom,
    span,
    before:
      before.length === 0
        ? NOTHING
        : before.map((s) => ({
            text: segmentText(s, redacted),
            tone: after.some((a) => sameSegment(a, s)) ? 'same' : 'gone',
          })),
    after:
      after.length === 0
        ? NOTHING
        : after.map((s) => ({
            text: segmentText(s, redacted),
            tone: before.some((b) => sameSegment(b, s)) ? 'same' : 'new',
          })),
  };
}
