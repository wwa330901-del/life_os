import { defaultJournalDate } from './journal-ai.service';

describe('半夜寫日記記在前一天', () => {
  it('台北 01:30 → 前一天', () => {
    expect(defaultJournalDate(new Date('2026-12-19T17:30:00Z'))).toBe('2026-12-19');
  });
  it('台北 04:59 → 前一天；05:00 → 今天（不填）', () => {
    expect(defaultJournalDate(new Date('2026-12-19T20:59:00Z'))).toBe('2026-12-19');
    expect(defaultJournalDate(new Date('2026-12-19T21:00:00Z'))).toBeUndefined();
  });
  it('晚上 23:00 → 今天（不填）', () => {
    expect(defaultJournalDate(new Date('2026-12-20T15:00:00Z'))).toBeUndefined();
  });
});
