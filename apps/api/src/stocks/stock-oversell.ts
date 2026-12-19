import { StockTransactionType } from '../../generated/prisma/client.js';

const EPSILON = 0.0001;

export interface OversellTrade {
  id?: string;
  type: StockTransactionType;
  shares: number;
  tradeDate: Date;
  createdAt?: Date;
}

export interface Oversell {
  tradeDate: Date;
  /** 那天賣之前手上有幾股 */
  held: number;
  /** 想賣幾股 */
  selling: number;
}

/** 照成交日順序走一遍，找出「賣的比當時手上多」的賣出。期初持股算最早的買入。
 * 同一天先買後賣（同日沖銷）照 createdAt。 */
export function findOversells(openingShares: number, trades: OversellTrade[]): Oversell[] {
  const sorted = [...trades].sort(
    (a, b) =>
      a.tradeDate.getTime() - b.tradeDate.getTime() ||
      (a.createdAt?.getTime() ?? Number.MAX_SAFE_INTEGER) - (b.createdAt?.getTime() ?? Number.MAX_SAFE_INTEGER),
  );
  let shares = openingShares;
  const found: Oversell[] = [];
  for (const t of sorted) {
    if (t.type === StockTransactionType.BUY) {
      shares += t.shares;
    } else {
      if (t.shares > shares + EPSILON) found.push({ tradeDate: t.tradeDate, held: Math.max(shares, 0), selling: t.shares });
      shares = Math.max(shares - t.shares, 0);
    }
  }
  return found;
}

const fmtShares = (n: number) => (Math.round(n * 10000) / 10000).toLocaleString('en-US');

export function oversellMessage(stockCode: string, o: Oversell): string {
  const date = o.tradeDate.toISOString().slice(0, 10);
  return o.held <= EPSILON
    ? `${date} 那時你手上沒有 ${stockCode}，不能賣出 ${fmtShares(o.selling)} 股。如果是開始記帳前就有的股票，請先到股票頁「期初持股」登記。`
    : `${date} 那時你只有 ${fmtShares(o.held)} 股 ${stockCode}，不能賣出 ${fmtShares(o.selling)} 股。`;
}
