import { Schema } from 'effect';
import { IsoDate, Segment } from '../domain/allocation';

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

/** Snapshots are written in the current shape only. */
export const encodeSnapshot = Schema.encodeSync(Snapshot);

/** Reads a stored snapshot, in the current or the legacy leave shape; anything else is a defect. */
export const decodeSnapshot = (stored: unknown): ReadonlyArray<Segment> | null =>
  Schema.decodeUnknownSync(StoredSnapshot)(stored);
