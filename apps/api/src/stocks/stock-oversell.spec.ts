import { findOversells, oversellMessage } from './stock-oversell';
import { StockTransactionType } from '../../generated/prisma/client.js';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const buy = (date: string, shares: number) => ({ type: StockTransactionType.BUY, shares, tradeDate: d(date) });
const sell = (date: string, shares: number) => ({ type: StockTransactionType.SELL, shares, tradeDate: d(date) });

describe('賣超檢查', () => {
  it('持 10 股賣 999 股 → 抓到', () => {
    const found = findOversells(0, [buy('2026-12-01', 10), sell('2026-12-02', 999)]);
    expect(found).toEqual([{ tradeDate: d('2026-12-02'), held: 10, selling: 999 }]);
    expect(oversellMessage('2330', found[0])).toContain('只有 10 股 2330，不能賣出 999 股');
  });

  it('剛好賣完、分批賣都可以', () => {
    expect(findOversells(0, [buy('2026-12-01', 10), sell('2026-12-02', 4), sell('2026-12-03', 6)])).toEqual([]);
  });

  it('期初持股算進去', () => {
    expect(findOversells(1000, [sell('2026-12-02', 1000)])).toEqual([]);
  });

  it('照日期順序，不是照輸入順序：先記賣、後補記更早的買入也可以', () => {
    expect(findOversells(0, [sell('2026-12-05', 10), buy('2026-12-01', 10)])).toEqual([]);
  });

  it('買在賣之後 → 賣的那天還沒有股票', () => {
    const found = findOversells(0, [buy('2026-12-05', 10), sell('2026-12-01', 10)]);
    expect(found).toHaveLength(1);
    expect(oversellMessage('0050', found[0])).toContain('手上沒有 0050');
  });

  it('同一天先買後賣看建立時間', () => {
    const t = (ms: number) => new Date(ms);
    expect(
      findOversells(0, [
        { ...sell('2026-12-01', 5), createdAt: t(2) },
        { ...buy('2026-12-01', 5), createdAt: t(1) },
      ]),
    ).toEqual([]);
  });
});
