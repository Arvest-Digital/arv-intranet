import type { ProjectId } from '@arv/kernel';
import { Schema } from 'effect';
import { IsoDate, Segment } from '../domain/allocation';
import { AllocationTerms } from '../domain/effort-allocation';

/**
 * A leave segment as snapshots stored it before stage 3 replaced the rate with the daily time
 * interval (ADR-0002, ADR-0003): `rateMinutes: null, ratePeriod: 'full-day'`. History of leave
 * allocations survives the stage 3 release (data-model «History snapshots»), so it is still read,
 * as a segment with no interval. Work segments in the old shape are deleted before the migration
 * (SAD §7 step 1) and stay a defect.
 */
const LegacyLeaveSegment = Schema.transform(
  Schema.Struct({
    startsOn: IsoDate,
    endsOn: IsoDate,
    rateMinutes: Schema.Null,
    ratePeriod: Schema.Literal('full-day'),
  }),
  Segment,
  {
    strict: true,
    decode: ({ startsOn, endsOn }) => ({
      startsOn,
      endsOn,
      startsAtMinute: null,
      endsAtMinute: null,
    }),
    encode: ({ startsOn, endsOn }) => ({
      startsOn,
      endsOn,
      rateMinutes: null,
      ratePeriod: 'full-day' as const,
    }),
  },
);

/** The before / after snapshots: an opaque JSON list of segments (data-model.md). */
const Snapshot = Schema.NullOr(Schema.Array(Segment));
const StoredSnapshot = Schema.NullOr(Schema.Array(Schema.Union(Segment, LegacyLeaveSegment)));

/**
 * Segment-list snapshots, written by the date range + daily interval model (`allocation.ts`) until
 * its use cases move to start + estimate (T08). Written in the stage 3 shape only.
 */
export const encodeSnapshot = Schema.encodeSync(Snapshot);

/** Reads a segment-list snapshot, in the stage 3 or the legacy leave shape; anything else is a defect. */
export const decodeSnapshot: (stored: unknown) => ReadonlyArray<Segment> | null =
  Schema.decodeUnknownSync(StoredSnapshot);

// ─── Start + estimate snapshots (schedule-effort-allocations ADR-0001, ADR-0002) ─────────────

/** History keeps an allocation's terms (`AllocationTerms`): start, estimate, title and layout, or leave dates. */
const TermsSnapshot = Schema.NullOr(AllocationTerms);

/** Snapshots are written in the start + estimate shape. */
export const encodeTerms = Schema.encodeSync(TermsSnapshot);

/**
 * A leave snapshot written before start + estimate: a list of one whole-day segment with no time,
 * in the stage 3 or the pre-stage-3 rate shape. Leave and its history survive the migration
 * (ADR-0002), so these are read as leave terms; the project comes from the history row.
 */
const OldLeaveSnapshot = Schema.Tuple(
  Schema.Union(
    Schema.Struct({
      startsOn: IsoDate,
      endsOn: IsoDate,
      startsAtMinute: Schema.Null,
      endsAtMinute: Schema.Null,
    }),
    Schema.Struct({
      startsOn: IsoDate,
      endsOn: IsoDate,
      rateMinutes: Schema.Null,
      ratePeriod: Schema.Literal('full-day'),
    }),
  ),
);

const decodeNewTerms = Schema.decodeUnknownEither(TermsSnapshot);
const decodeOldLeave = Schema.decodeUnknownSync(OldLeaveSnapshot);

/**
 * Reads a stored snapshot as allocation terms: the start + estimate shape, or an old leave snapshot
 * (as leave on `projectId`). An old work snapshot is a defect: migration 0008 deleted them with
 * their test work allocations (ADR-0002).
 */
export const decodeTerms = (stored: unknown, projectId: ProjectId): AllocationTerms | null => {
  const terms = decodeNewTerms(stored);
  if (terms._tag === 'Right') return terms.right;
  const [{ startsOn, endsOn }] = decodeOldLeave(stored);
  return { kind: 'leave', projectId, startsOn, endsOn };
};
