import { Clock, Context, Effect, Layer } from 'effect';

/** A moment on the company calendar: its business date and whole minutes from midnight, 0–1439. */
export interface BusinessInstant {
  readonly date: string;
  readonly minute: number;
}

/**
 * Today's business date, `YYYY-MM-DD`, in the company time zone (sad §8 Dates and time zone), and
 * the moment now on that calendar (planner-tracker D-08: the «now» line). Read through Effect's
 * `Clock`, so a test fixes it with `TestClock` or its own `Clock`.
 */
export class Today extends Context.Tag('@arv/kernel/Today')<
  Today,
  { readonly date: Effect.Effect<string>; readonly now: Effect.Effect<BusinessInstant> }
>() {}

const dateFormat = (timeZone: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

/** The `YYYY-MM-DD` calendar date of `epochMillis` in `timeZone` (an IANA name). */
export const calendarDateIn = (timeZone: string) => {
  const format = dateFormat(timeZone);
  return (epochMillis: number): string => {
    const parts = format.formatToParts(epochMillis);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  };
};

/** The business date and minute of `epochMillis` in `timeZone` (an IANA name). */
export const businessInstantIn = (timeZone: string) => {
  const toDate = calendarDateIn(timeZone);
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return (epochMillis: number): BusinessInstant => {
    const parts = format.formatToParts(epochMillis);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((p) => p.type === type)?.value ?? 0);
    return { date: toDate(epochMillis), minute: part('hour') * 60 + part('minute') };
  };
};

/**
 * `Today` for `timeZone` (the api's `COMPANY_TIME_ZONE`). An unknown zone is a defect when the
 * Layer is built, never a date in the wrong zone.
 */
export const TodayLive = (timeZone: string): Layer.Layer<Today> =>
  Layer.sync(Today, () => {
    const toDate = calendarDateIn(timeZone); // RangeError for an unknown zone
    const toInstant = businessInstantIn(timeZone);
    return {
      date: Effect.map(Clock.currentTimeMillis, toDate),
      now: Effect.map(Clock.currentTimeMillis, toInstant),
    };
  });
