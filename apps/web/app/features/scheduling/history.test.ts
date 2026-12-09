import { describe, expect, it } from 'vitest';
import { entryView, segmentText, spanFields } from './history';
import { atlasHistory, redactedLeaveHistory, visibleLeaveHistory } from './test-data';

const [imported, split, shifted, reflowed, trimmed, changed] = atlasHistory.map(entryView);

describe('history entries (AC-16; schedule-effort-allocations T21)', () => {
  it('names the importer and shows the imported start, end, estimate and title', () => {
    expect(imported).toMatchObject({
      label: 'Imported',
      who: 'Andrii Melnyk',
      when: '28 Sep 2026, 16:40',
      note: 'Imported by Andrii in the one-time import',
      // A work entry's span says from when: no separate effective day.
      effectiveFrom: null,
      span: [
        { label: 'Start', before: '—', after: 'Mon 16 Nov, 10:00', changed: true },
        { label: 'End', before: '—', after: 'Wed 18 Nov, 14:00', changed: true },
        { label: 'Estimate', before: '—', after: '20h', changed: true },
        { label: 'Title', before: '—', after: 'Discovery', changed: true },
      ],
    });
  });

  it('says a split was caused by an allocation placed inside it, keeping start and title (AC-03)', () => {
    expect(split).toMatchObject({
      label: 'Split',
      who: 'Marko Ivanov',
      note: 'Split by an allocation Marko placed inside it',
      span: [
        { label: 'Start', before: 'Mon 16 Nov, 10:00', after: 'Mon 16 Nov, 10:00', changed: false },
        { label: 'End', before: 'Wed 18 Nov, 14:00', after: 'Mon 16 Nov, 17:00', changed: true },
        { label: 'Estimate', before: '20h', after: '7h', changed: true },
        { label: 'Title', before: 'Discovery', after: 'Discovery', changed: false },
      ],
    });
  });

  it('says a shift was caused by a change to another allocation, estimate kept (AC-04)', () => {
    expect(shifted).toMatchObject({
      label: 'Moved',
      note: "Moved by Marko's change to another allocation",
      span: [
        { label: 'Start', before: 'Mon 16 Nov, 10:00', after: 'Tue 17 Nov, 10:00', changed: true },
        { label: 'End', before: 'Mon 16 Nov, 17:00', after: 'Tue 17 Nov, 17:00', changed: true },
        { label: 'Estimate', before: '7h', after: '7h', changed: false },
        { label: 'Title', changed: false },
      ],
    });
  });

  it('says a reflow was caused by a holiday, leave or working hours change (AC-07)', () => {
    expect(reflowed).toMatchObject({
      label: 'Reflowed',
      who: 'Andrii Melnyk',
      note: 'Moved by a holiday, leave or working hours change by Andrii',
      span: [
        { label: 'Start', before: 'Tue 17 Nov, 10:00', after: 'Wed 18 Nov, 10:00', changed: true },
        { label: 'End', before: 'Tue 17 Nov, 17:00', after: 'Wed 18 Nov, 17:00', changed: true },
        { label: 'Estimate', before: '7h', after: '7h', changed: false },
        { label: 'Title', changed: false },
      ],
    });
  });

  it('says a trim cut the estimate at a project close or employment end (AC-08)', () => {
    expect(trimmed).toMatchObject({
      label: 'Trimmed',
      note: "Trimmed at Atlas CRM's close or the employment end, set by Andrii",
      span: [
        { label: 'Start', changed: false },
        { label: 'End', before: 'Wed 18 Nov, 17:00', after: 'Wed 18 Nov, 14:00', changed: true },
        { label: 'Estimate', before: '7h', after: '4h', changed: true },
        { label: 'Title', changed: false },
      ],
    });
  });

  it('shows a new title as the only change of an edit (AC-16)', () => {
    expect(changed).toMatchObject({ label: 'Changed', who: 'Marko Ivanov', note: null });
    expect(changed?.span?.filter((f) => f.changed)).toEqual([
      { label: 'Title', before: 'Discovery', after: 'Discovery workshop', changed: true },
    ]);
  });

  it('leaves the title line out when neither side has one, and shows a removal', () => {
    const at = { date: '2026-11-16', minute: 600 };
    const untitled = { startsAt: at, endsAt: at, estimateMinutes: 60, title: null };
    expect(spanFields(untitled, null)?.map((f) => [f.label, f.after])).toEqual([
      ['Start', '—'],
      ['End', '—'],
      ['Estimate', '—'],
    ]);
    expect(spanFields(null, null)).toBeNull();
  });

  it('shows leave as its days: «Away» when its type is hidden, full days otherwise (AC-29)', () => {
    const [created, grown] = redactedLeaveHistory.map(entryView);
    expect(created).toMatchObject({ span: null, effectiveFrom: '2026-11-12' });
    expect(grown?.after).toEqual([{ text: '12 Nov–13 Nov · Away', tone: 'new' }]);
    expect(visibleLeaveHistory.map(entryView)[1]?.after).toEqual([
      { text: '12 Nov–13 Nov · Full days', tone: 'new' },
    ]);
  });

  it('shows the daily interval, up to 24:00 (schedule-daily-view AC-23)', () => {
    const day = { startsOn: '2026-11-02', endsOn: '2026-11-06' };
    expect(segmentText({ ...day, startsAtMinute: 540, endsAtMinute: 1020 }, false)).toBe(
      '2 Nov–6 Nov · 09:00–17:00',
    );
    expect(segmentText({ ...day, startsAtMinute: 1335, endsAtMinute: 1440 }, false)).toBe(
      '2 Nov–6 Nov · 22:15–24:00',
    );
  });
});
