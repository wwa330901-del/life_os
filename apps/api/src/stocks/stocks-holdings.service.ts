import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StocksAccessService } from './stocks-access.service';
import { StocksPriceService } from './stocks-price.service';
import { StockTransactionType } from '../../generated/prisma/client.js';
import { findOversells, oversellMessage, type OversellTrade } from './stock-oversell';

const ZERO_SHARES_EPSILON = 0.0001;

/** 持股快取 (2026-08-05) — `list()` used to recompute EVERY stock code's
 * entire average-cost-basis history from scratch on every single read
 * (home dashboard widget, LINE 持股總覽, App 持股總覽 tab — all of them),
 * the same unbounded-query class of problem fixed elsewhere for
 * 知識庫/代辦事項, except here pagination can't fix it: average-cost-basis
 * is genuinely order-dependent (hand-verified — the same set of buy/sell
 * transactions in a different order produces a different final cost
 * basis), so there's no way to bound the read cost without materializing
 * the running state somewhere. `recompute` is the one place that does the
 * real (bounded-to-one-stockCode) history walk now; `list` just reads the
 * cache table. Every write path that touches a `StockTransaction` MUST
 * call `recompute` for the affected stockCode(s) afterward — see
 * `StocksTransactionsService.create/update/remove` and
 * `StocksRecurringService.fulfillPendingReply`. Deliberately always a full
 * recompute rather than an "apply this new transaction's delta on top of
 * the cache" shortcut — a backfilled transaction can have ANY tradeDate
 * (see the earlier 借貸/股票 backfill discussion this same session), so a
 * newly-created row isn't guaranteed to be chronologically last; only a
 * full walk in `tradeDate` order is safe. */
@Injectable()
export class StocksHoldingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StocksAccessService,
    private readonly prices: StocksPriceService,
  ) {}

  async list(userId: string, spaceId: string) {
    await this.access.assertPersonalSpace(userId, spaceId);
    let holdings = await this.prisma.stockHolding.findMany({ where: { spaceId } });

    // Self-heal: a space with real trade history but zero cache rows means
    // this space's cache was never populated (the migration that added
    // `StockHolding` doesn't backfill existing production data — there's
    // no backfill script run against it, this IS the backfill) — recompute
    // every stock code this space has ever traded, once, the first time
    // anyone reads it after this feature shipped. Every read after that is
    // a plain cache-table read again.
    if (holdings.length === 0) {
      const [tradedRows, openingRows] = await Promise.all([
        this.prisma.stockTransaction.findMany({ where: { spaceId }, distinct: ['stockCode'], select: { stockCode: true } }),
        this.prisma.stockOpeningPosition.findMany({ where: { spaceId }, select: { stockCode: true } }),
      ]);
      const traded = [...new Set([...tradedRows, ...openingRows].map((r) => r.stockCode))].map((stockCode) => ({ stockCode }));
      for (const { stockCode } of traded) {
        await this.recompute(spaceId, stockCode);
      }
      if (traded.length > 0) {
        holdings = await this.prisma.stockHolding.findMany({ where: { spaceId } });
      }
    }

    if (holdings.length === 0) return [];

    const prices = await this.prisma.stockPriceCache.findMany({
      where: { stockCode: { in: holdings.map((h) => h.stockCode) } },
    });
    const priceByCode = new Map(prices.map((p) => [p.stockCode, p]));

    return holdings.map((h) => {
      const price = priceByCode.get(h.stockCode);
      const currentPrice = price?.intradayPrice ?? price?.dailyClosePrice ?? null;
      const marketValue = currentPrice != null ? h.shares * currentPrice : null;
      return {
        stockCode: h.stockCode,
        stockName: price?.stockName ?? null,
        shares: h.shares,
        costBasis: h.costBasis,
        averageCost: h.costBasis / h.shares,
        currentPrice,
        marketValue,
        gainLoss: marketValue != null ? marketValue - h.costBasis : null,
      };
    });
  }

  /** Full average-cost-basis walk for exactly one (spaceId, stockCode) —
   * bounded to that stock's own trade history, not the whole space's.
   * Upserts the cache row, or deletes it once shares round to ~0 (so
   * `list()` never has to filter zero-share rows itself). */
  async recompute(spaceId: string, stockCode: string): Promise<void> {
    const opening = await this.prisma.stockOpeningPosition.findUnique({
      where: { spaceId_stockCode: { spaceId, stockCode } },
    });
    const transactions = await this.prisma.stockTransaction.findMany({
      // pending:true 是定期定額到期還沒填成交價的佔位列（0 股、金額是
      // 目標金額不是真的成交價），絕對不能被算進平均成本，否則會把
      // costBasis 灌水但完全不加股數。
      where: { spaceId, stockCode, pending: false },
      orderBy: [{ tradeDate: 'asc' }, { createdAt: 'asc' }],
    });

    // 期初持股當成最早的一筆買入。
    let shares = opening?.shares ?? 0;
    let costBasis = opening?.totalCost ?? 0;
    for (const t of transactions) {
      if (t.type === StockTransactionType.BUY) {
        shares += t.shares;
        costBasis += t.totalCost;
      } else {
        const sellShares = Math.min(t.shares, shares);
        const costRemoved = shares > 0 ? (sellShares / shares) * costBasis : 0;
        shares -= sellShares;
        costBasis -= costRemoved;
      }
    }

    if (shares <= ZERO_SHARES_EPSILON) {
      await this.prisma.stockHolding.deleteMany({ where: { spaceId, stockCode } });
      return;
    }

    await this.prisma.stockHolding.upsert({
      where: { spaceId_stockCode: { spaceId, stockCode } },
      create: { spaceId, stockCode, shares, costBasis },
      update: { shares, costBasis },
    });
  }

  /** 賣超過持股就擋（2026-12-20 實測報告第 1 項：持 10 股能記賣 999 股，交割時把假的賣出款記進銀行）。
   * change 把目前的交易列表改成「改完之後」的樣子再整段走一遍；原本就已經有賣超的舊資料
   * 不會因此卡住，只有這次的改動讓賣超變多才擋。 */
  async assertNoOversell(
    spaceId: string,
    stockCode: string,
    change: { trades?: (current: OversellTrade[]) => OversellTrade[]; openingShares?: number },
  ): Promise<void> {
    const [opening, rows] = await Promise.all([
      this.prisma.stockOpeningPosition.findUnique({ where: { spaceId_stockCode: { spaceId, stockCode } } }),
      this.prisma.stockTransaction.findMany({
        where: { spaceId, stockCode, pending: false },
        select: { id: true, type: true, shares: true, tradeDate: true, createdAt: true },
      }),
    ]);
    const before = findOversells(opening?.shares ?? 0, rows);
    const after = findOversells(change.openingShares ?? opening?.shares ?? 0, change.trades ? change.trades(rows) : rows);
    if (after.length > before.length) {
      const known = new Set(before.map((o) => `${o.tradeDate.getTime()}:${o.selling}`));
      const added = after.find((o) => !known.has(`${o.tradeDate.getTime()}:${o.selling}`)) ?? after[0];
      throw new BadRequestException(oversellMessage(stockCode, added));
    }
  }

  /** 期初持股（2026-10-06）：開始記帳前就有的股票，跟帳戶期初餘額一樣不動到任何帳戶。 */
  async listOpenings(userId: string, spaceId: string) {
    await this.access.assertPersonalSpace(userId, spaceId);
    const rows = await this.prisma.stockOpeningPosition.findMany({ where: { spaceId }, orderBy: { stockCode: 'asc' } });
    const prices = await this.prisma.stockPriceCache.findMany({
      where: { stockCode: { in: rows.map((r) => r.stockCode) } },
      select: { stockCode: true, stockName: true },
    });
    const names = new Map(prices.map((p) => [p.stockCode, p.stockName]));
    return rows.map((r) => ({
      stockCode: r.stockCode,
      stockName: names.get(r.stockCode) ?? null,
      shares: r.shares,
      totalCost: r.totalCost,
      averageCost: r.shares > 0 ? r.totalCost / r.shares : 0,
    }));
  }

  async setOpening(userId: string, spaceId: string, input: { stockCode: string; shares: number; averageCost: number }) {
    await this.access.assertPersonalSpace(userId, spaceId);
    const stockCode = input.stockCode.trim().toUpperCase();
    if (!stockCode) throw new BadRequestException('請填股票代號');
    const totalCost = input.shares * input.averageCost;
    await this.prices.assertStockExists(stockCode);
    await this.assertNoOversell(spaceId, stockCode, { openingShares: input.shares });
    await this.prisma.stockOpeningPosition.upsert({
      where: { spaceId_stockCode: { spaceId, stockCode } },
      create: { spaceId, stockCode, shares: input.shares, totalCost },
      update: { shares: input.shares, totalCost },
    });
    await this.recompute(spaceId, stockCode);
    return { stockCode, shares: input.shares, totalCost };
  }

  async removeOpening(userId: string, spaceId: string, stockCode: string) {
    await this.access.assertPersonalSpace(userId, spaceId);
    await this.assertNoOversell(spaceId, stockCode, { openingShares: 0 });
    await this.prisma.stockOpeningPosition.deleteMany({ where: { spaceId, stockCode } });
    await this.recompute(spaceId, stockCode);
    return { ok: true };
  }
}
