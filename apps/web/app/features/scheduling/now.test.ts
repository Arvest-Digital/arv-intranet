import { describe, expect, it } from 'vitest';
import {
  advance,
  doneNowEstimate,
  elapsedMinutes,
  elapsedText,
  factPieces,
  isUnderNow,
  nowStart,
  outsideWindow,
} from './now';

const MON = '2026-11-16';
const TUE = '2026-11-17';
const at = (date: string, minute: number) => ({ date, minute });

describe('advance', () => {
  it('moves the moment on, across midnight', () => {
    expect(advance(at(MON, 600), 30)).toEqual(at(MON, 630));
    expect(advance(at(MON, 1430), 20)).toEqual(at(TUE, 10));
    expect(advance(at(MON, 600), 0.5)).toEqual(at(MON, 600.5));
  });
});

describe('the booking under now (planner-tracker D-08)', () => {
  const span = { startsAt: at(MON, 22 * 60), endsAt: at(TUE, 60) };

  it('is under now from its start up to, not at, its end', () => {
    expect(isUnderNow(span, at(MON, 22 * 60))).toBe(true);
    expect(isUnderNow(span, at(TUE, 30))).toBe(true);
    expect(isUnderNow(span, at(TUE, 60))).toBe(false);
    expect(isUnderNow(span, at(MON, 21 * 60))).toBe(false);
  });

  it('counts the laid-out minutes before now: «1h 40m of 3h»', () => {
    const pieces = [
      { date: MON, startMinute: 22 * 60, endMinute: 24 * 60 },
      { date: TUE, startMinute: 0, endMinute: 60 },
    ];
    expect(elapsedMinutes(pieces, at(MON, 23 * 60 + 40))).toBe(100);
    expect(elapsedText(100, 180)).toBe('1h 40m of 3h');
    // Over midnight: Monday's piece whole, Tuesday's up to now.
    expect(elapsedMinutes(pieces, at(TUE, 20))).toBe(140);
  });

  it('«Done now» saves the time so far to the quarter hour, at least a quarter', () => {
    expect(doneNowEstimate(100)).toBe(105);
    expect(doneNowEstimate(97)).toBe(90);
    expect(doneNowEstimate(3)).toBe(15);
  });

  it('«Switch to…» starts at now to the quarter hour', () => {
    expect(nowStart(at(MON, 14 * 60 + 7))).toEqual(at(MON, 14 * 60));
    expect(nowStart(at(MON, 14 * 60 + 8))).toEqual(at(MON, 14 * 60 + 15));
    expect(nowStart(at(MON, 23 * 60 + 55))).toEqual(at(TUE, 0));
  });
});

describe('outsideWindow (planner-tracker D-10)', () => {
  it('is outside before the window, at or after its end, and on a day without one', () => {
    const hours = { startMinute: 540, endMinute: 1080 };
    expect(outsideWindow(at(MON, 600), hours)).toBe(false);
    expect(outsideWindow(at(MON, 540), hours)).toBe(false);
    expect(outsideWindow(at(MON, 480), hours)).toBe(true);
    expect(outsideWindow(at(MON, 1080), hours)).toBe(true);
    expect(outsideWindow(at(MON, 600), null)).toBe(true);
  });
});

describe('factPieces (planner-tracker D-09)', () => {
  const D = '2026-11-17';
  const piece = (startMinute: number, endMinute: number) => ({ date: D, startMinute, endMinute });
  const now = { date: D, minute: 14 * 60 };

  it('draws the api pieces as they are without a timer', () => {
    expect(factPieces({ loggedPieces: [piece(540, 600)] }, now)).toEqual([piece(540, 600)]);
    expect(factPieces({}, now)).toEqual([]);
  });

  it('moves the running timer on to now', () => {
    const bar = {
      loggedPieces: [piece(540, 600), piece(780, 800)],
      timerStartedAt: { date: D, minute: 780 },
    };
    expect(factPieces(bar, now)).toEqual([piece(540, 600), piece(780, 840)]);
    expect(factPieces(bar, null)).toEqual(bar.loggedPieces);
  });

  it('draws a timer started after the api answered from its start', () => {
    const bar = { loggedPieces: [piece(540, 600)], timerStartedAt: { date: D, minute: 820 } };
    expect(factPieces(bar, now)).toEqual([piece(540, 600), piece(820, 840)]);
  });
});
