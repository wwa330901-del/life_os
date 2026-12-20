import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LineNotifierService } from '../line-notifier/line-notifier.service';
import { FinanceAccountsService } from './finance-accounts.service';
import { FinanceBudgetsService } from './finance-budgets.service';
import { recurringRecordedMessage } from './finance-recurring-message';
import { recurringAskButtons, recurringAskText, recurringVerb } from './finance-recurring-confirm';
import { assertAmountInRange } from './amount-limit';
import { taipeiDateKey } from '../common/taipei-date';
import {
  FinanceRecurringPendingStatus,
  FinanceTransactionType,
  type FinanceRecurringPending,
} from '../../generated/prisma/client.js';

/** 按了「金額不一樣」之後，多久內打的數字算是在回答這一筆。 */
export const AMOUNT_REPLY_WINDOW_MS = 30 * 60 * 1000;

const dayLabel = (d: Date) => `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;

type RecurringFull = {
  id: string;
  spaceId: string;
  type: FinanceTransactionType;
  amount: number | null;
  note: string | null;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  active: boolean;
  account: { name: string };
  toAccount: { name: string } | null;
  category: { name: string } | null;
};

const withRecurring = { recurring: { include: { account: true, toAccount: true, category: true } } } as const;

export function recurringLabel(r: RecurringFull): string {
  if (r.note) return r.note;
  if (r.type === FinanceTransactionType.TRANSFER) return `${r.account.name} → ${r.toAccount?.name ?? ''}`;
  return r.category?.name ?? (r.type === FinanceTransactionType.INCOME ? '收入' : '支出');
}

export type ConfirmResult =
  | { outcome: 'recorded'; message: string }
  | { outcome: 'reconciled'; message: string }
  | { outcome: 'already'; message: string };

/** 定期交易「先確認再記帳」（2026-12-20）：扣款日到了先問，按「已扣款」才記；
 * 「還沒」或沒回就隔天再問，一直到確認或按「這期沒有」。App 和 LINE 共用。 */
@Injectable()
export class FinanceRecurringConfirmService {
  private readonly logger = new Logger(FinanceRecurringConfirmService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly lineNotifier: LineNotifierService,
    private readonly accounts: FinanceAccountsService,
    private readonly budgets: FinanceBudgetsService,
  ) {}

  /** 扣款日到了：建這一期的待確認並用 LINE 問（同一期只建一次）。 */
  async open(r: RecurringFull, dueDate: Date, todayKey: string): Promise<void> {
    const pending = await this.prisma.financeRecurringPending.upsert({
      where: { recurringId_dueDate: { recurringId: r.id, dueDate } },
      create: { recurringId: r.id, spaceId: r.spaceId, dueDate, lastAskedDate: todayKey },
      update: {},
    });
    if (pending.status !== FinanceRecurringPendingStatus.PENDING) return;
    await this.ask(pending, r, todayKey);
  }

  /** 每小時（9 點後）：還沒確認、今天還沒問過的，再問一次。 */
  async askAgainDue(todayKey: string): Promise<void> {
    const rows = await this.prisma.financeRecurringPending.findMany({
      where: {
        status: FinanceRecurringPendingStatus.PENDING,
        OR: [{ lastAskedDate: null }, { lastAskedDate: { lt: todayKey } }],
        recurring: { active: true },
      },
      include: withRecurring,
    });
    for (const p of rows) {
      const claimed = await this.prisma.financeRecurringPending.updateMany({
        where: { id: p.id, status: FinanceRecurringPendingStatus.PENDING, lastAskedDate: p.lastAskedDate },
        data: { lastAskedDate: todayKey },
      });
      if (claimed.count === 0) continue;
      await this.ask(p, p.recurring, todayKey).catch((error) =>
        this.logger.error(`定期交易待確認 ${p.id} 再問失敗`, error),
      );
    }
  }

  private async ask(p: FinanceRecurringPending, r: RecurringFull, todayKey: string) {
    const text = recurringAskText({
      pendingId: p.id,
      label: recurringLabel(r),
      type: r.type,
      amount: r.amount,
      accountName: r.account.name,
      toAccountName: r.toAccount?.name,
      dueDate: p.dueDate,
      todayKey,
    });
    await this.lineNotifier.notifyBySpace(r.spaceId, text, recurringAskButtons(p.id, r.type, r.amount != null));
  }

  /** App「定期交易」頁上方的「待確認」。 */
  async listPending(spaceId: string) {
    const rows = await this.prisma.financeRecurringPending.findMany({
      where: { spaceId, status: FinanceRecurringPendingStatus.PENDING },
      include: withRecurring,
      orderBy: { dueDate: 'asc' },
    });
    return rows.map((p) => ({
      id: p.id,
      recurringId: p.recurringId,
      label: recurringLabel(p.recurring),
      type: p.recurring.type,
      amount: p.recurring.amount,
      accountName: p.recurring.account.name,
      toAccountName: p.recurring.toAccount?.name ?? null,
      dueDate: p.dueDate.toISOString().slice(0, 10),
    }));
  }

  private async getPending(spaceId: string, id: string) {
    const p = await this.prisma.financeRecurringPending.findFirst({ where: { id, spaceId }, include: withRecurring });
    if (!p) throw new NotFoundException('找不到這筆定期交易，可能已經刪掉了');
    return p;
  }

  private alreadyMessage(p: FinanceRecurringPending & { recurring: RecurringFull }): string {
    const label = recurringLabel(p.recurring);
    return p.status === FinanceRecurringPendingStatus.SKIPPED
      ? `「${label}」${dayLabel(p.dueDate)} 這期已經設成沒有了。`
      : `「${label}」${dayLabel(p.dueDate)} 這期已經記過了，不會重複記。`;
  }

  /** 已扣款：記帳（amount 不給就用設定的金額）。 */
  async confirm(spaceId: string, id: string, amount?: number): Promise<ConfirmResult> {
    const p = await this.getPending(spaceId, id);
    if (p.status !== FinanceRecurringPendingStatus.PENDING) return { outcome: 'already', message: this.alreadyMessage(p) };
    const r = p.recurring;
    const value = amount ?? r.amount;
    if (value == null) throw new BadRequestException('這筆每期金額不一樣，請輸入實際金額');
    if (!(value > 0)) throw new BadRequestException('金額要大於 0');
    assertAmountInRange(value);

    const claimed = await this.prisma.financeRecurringPending.updateMany({
      where: { id, status: FinanceRecurringPendingStatus.PENDING },
      data: { status: FinanceRecurringPendingStatus.CONFIRMED, resolvedAt: new Date(), awaitingAmountAt: null },
    });
    if (claimed.count === 0) return { outcome: 'already', message: this.alreadyMessage({ ...p, status: FinanceRecurringPendingStatus.CONFIRMED }) };

    const label = recurringLabel(r);
    try {
      // 扣款日之後平帳過：那時的餘額已經包含這筆了，再記會重複。
      const reconciled = await findReconciliationOnOrAfter(this.prisma, r.spaceId, [r.accountId, ...(r.toAccountId ? [r.toAccountId] : [])], p.dueDate);
      if (reconciled) {
        return {
          outcome: 'reconciled',
          message:
            `✅「${label}」${dayLabel(p.dueDate)} 這期確認了，但沒有另外記帳：` +
            `你 ${dayLabel(reconciled.date)} 平帳過「${reconciled.accountName}」，那時的餘額已經包含它了。`,
        };
      }
      const tx = await this.prisma.financeTransaction.create({
        data: {
          spaceId: r.spaceId,
          type: r.type,
          amount: value,
          accountId: r.accountId,
          toAccountId: r.type === FinanceTransactionType.TRANSFER ? r.toAccountId : null,
          categoryId: r.type === FinanceTransactionType.TRANSFER ? null : r.categoryId,
          date: p.dueDate,
          note: r.note ?? undefined,
        },
      });
      await this.prisma.financeRecurringPending.update({ where: { id }, data: { transactionId: tx.id } });
      if (tx.type === FinanceTransactionType.EXPENSE && tx.categoryId) {
        await this.budgets.notifyIfOverspent(r.spaceId, tx.categoryId, tx.date).catch(() => undefined);
      }
      const balance = await this.accounts.balanceOf(r.spaceId, r.accountId).catch(() => null);
      return {
        outcome: 'recorded',
        message: recurringRecordedMessage({
          header: `✅ 確認${recurringVerb(r.type)}，已記帳`,
          label,
          type: r.type,
          amount: value,
          accountName: r.account.name,
          toAccountName: r.toAccount?.name,
          date: p.dueDate,
          balance,
        }),
      };
    } catch (error) {
      await this.prisma.financeRecurringPending
        .update({ where: { id }, data: { status: FinanceRecurringPendingStatus.PENDING, resolvedAt: null } })
        .catch(() => undefined);
      throw error;
    }
  }

  /** 這期沒有（例如這個月停扣）：不記帳、不再問。 */
  async skip(spaceId: string, id: string): Promise<string> {
    const p = await this.getPending(spaceId, id);
    if (p.status !== FinanceRecurringPendingStatus.PENDING) return this.alreadyMessage(p);
    await this.prisma.financeRecurringPending.update({
      where: { id },
      data: { status: FinanceRecurringPendingStatus.SKIPPED, resolvedAt: new Date(), awaitingAmountAt: null },
    });
    return `好，「${recurringLabel(p.recurring)}」${dayLabel(p.dueDate)} 這期不記，也不會再問。`;
  }

  /** 還沒：今天不再問，明天早上再問。 */
  async later(spaceId: string, id: string): Promise<string> {
    const p = await this.getPending(spaceId, id);
    if (p.status !== FinanceRecurringPendingStatus.PENDING) return this.alreadyMessage(p);
    await this.prisma.financeRecurringPending.update({
      where: { id },
      data: { lastAskedDate: taipeiDateKey(new Date()), awaitingAmountAt: null },
    });
    return `好，「${recurringLabel(p.recurring)}」明天早上再問你。`;
  }

  /** 金額不一樣／輸入金額：接下來 30 分鐘內打的數字就當實際金額。 */
  async startAmountEntry(spaceId: string, id: string): Promise<string> {
    const p = await this.getPending(spaceId, id);
    if (p.status !== FinanceRecurringPendingStatus.PENDING) return this.alreadyMessage(p);
    // 同一個人一次只等一筆，免得一個數字不知道要給誰。
    await this.prisma.financeRecurringPending.updateMany({
      where: { spaceId, awaitingAmountAt: { not: null } },
      data: { awaitingAmountAt: null },
    });
    await this.prisma.financeRecurringPending.update({ where: { id }, data: { awaitingAmountAt: new Date() } });
    const verb = recurringVerb(p.recurring.type);
    return `「${recurringLabel(p.recurring)}」實際${verb}多少？直接打數字，例如 1520。`;
  }

  /** LINE 打字：正在等金額的那一筆（30 分鐘內按的），沒有就 null。 */
  async awaitingAmount(spaceId: string) {
    return this.prisma.financeRecurringPending.findFirst({
      where: {
        spaceId,
        status: FinanceRecurringPendingStatus.PENDING,
        awaitingAmountAt: { gte: new Date(Date.now() - AMOUNT_REPLY_WINDOW_MS) },
      },
    });
  }

  async clearAwaiting(id: string) {
    await this.prisma.financeRecurringPending.update({ where: { id }, data: { awaitingAmountAt: null } }).catch(() => undefined);
  }
}

/** 這些帳戶在 date 當天或之後有沒有平帳紀錄（最早那筆）。 */
export async function findReconciliationOnOrAfter(
  prisma: PrismaService,
  spaceId: string,
  accountIds: string[],
  date: Date,
): Promise<{ date: Date; accountName: string } | null> {
  const found = await prisma.financeReconciliation.findFirst({
    where: { spaceId, accountId: { in: accountIds }, date: { gte: date } },
    include: { account: true },
    orderBy: { date: 'asc' },
  });
  return found ? { date: found.date, accountName: found.account.name } : null;
}
