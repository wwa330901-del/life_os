import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { FinanceAccessService } from './finance-access.service';
import { FinanceTransactionsService } from './finance-transactions.service';
import { LineNotifierService } from '../line-notifier/line-notifier.service';
import { FinanceAccountsService } from './finance-accounts.service';
import { recurringRecordedMessage } from './finance-recurring-message';
import {
  FinanceRecurringHolidayAdjustment,
  FinanceTransactionType,
} from '../../generated/prisma/client.js';
import { dueTriggerDate, recurringMonthStatus } from './finance-recurring-schedule';
import { taipeiDateKey, taipeiHour } from '../common/taipei-date';
import { CreateFinanceRecurringTransactionDto } from './dto/create-finance-recurring-transaction.dto';
import { UpdateFinanceRecurringTransactionDto } from './dto/update-finance-recurring-transaction.dto';
import { assertAmountInRange } from './amount-limit';
import { FinanceRecurringConfirmService, findReconciliationOnOrAfter } from './finance-recurring-confirm.service';

/** 扣款日／平帳日都是 UTC 午夜存的日期，顯示成「11/5」。 */
function dayLabel(date: Date): string {
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}`;
}

type RecurringWithRelations = {
  id: string;
  spaceId: string;
  type: FinanceTransactionType;
  amount: number | null;
  note: string | null;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  active: boolean;
  requireConfirm: boolean;
  holidayAdjustment: FinanceRecurringHolidayAdjustment;
  account: { name: string };
  toAccount: { name: string } | null;
  category: { name: string } | null;
};

@Injectable()
export class FinanceRecurringTransactionsService {
  private readonly logger = new Logger(FinanceRecurringTransactionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: FinanceAccessService,
    private readonly transactions: FinanceTransactionsService,
    private readonly lineNotifier: LineNotifierService,
    private readonly accounts: FinanceAccountsService,
    private readonly confirmations: FinanceRecurringConfirmService,
  ) {}

  /** 每一筆都附上這個月有沒有記了、下次哪天（firedThisMonth / thisMonthDate / nextDate）。 */
  async list(userId: string, spaceId: string) {
    await this.access.assertPersonalSpace(userId, spaceId);
    const rows = await this.prisma.financeRecurringTransaction.findMany({
      where: { spaceId },
      orderBy: { dayOfMonth: 'asc' },
      include: { pendings: { where: { status: 'PENDING' }, select: { id: true } } },
    });
    return rows.map(({ pendings, ...r }) => ({ ...r, ...this.monthStatus(r), pendingConfirm: pendings.length > 0 }));
  }

  /** 首頁「每月固定的」小工具用：狀態＋顯示用的名稱和帳戶。 */
  async statusForSpace(spaceId: string) {
    const rows = await this.prisma.financeRecurringTransaction.findMany({
      where: { spaceId, active: true },
      orderBy: { dayOfMonth: 'asc' },
      include: { account: true, toAccount: true, category: true, pendings: { where: { status: 'PENDING' }, select: { id: true } } },
    });
    return rows.map((r) => ({
      id: r.id,
      pendingConfirm: r.pendings.length > 0,
      requireConfirm: r.requireConfirm,
      label: r.note ?? this.describe(r),
      type: r.type,
      amount: r.amount,
      accountName: r.account.name,
      dayOfMonth: r.dayOfMonth,
      ...this.monthStatus(r),
    }));
  }

  private monthStatus(r: { dayOfMonth: number; holidayAdjustment: FinanceRecurringHolidayAdjustment; lastTriggeredMonth: string | null }) {
    const [year, month, day] = taipeiDateKey(new Date()).split('-').map(Number);
    return recurringMonthStatus({ year, month: month - 1, day }, r.dayOfMonth, r.holidayAdjustment, r.lastTriggeredMonth);
  }

  async create(userId: string, spaceId: string, dto: CreateFinanceRecurringTransactionDto) {
    assertAmountInRange(dto.amount);
    await this.access.assertPersonalSpace(userId, spaceId);
    await this.transactions.validate(spaceId, dto);
    return this.prisma.financeRecurringTransaction.create({
      data: {
        spaceId,
        type: dto.type,
        amount: dto.amount ?? null,
        accountId: dto.accountId,
        toAccountId: dto.type === FinanceTransactionType.TRANSFER ? dto.toAccountId : null,
        categoryId: dto.type === FinanceTransactionType.TRANSFER ? null : dto.categoryId,
        dayOfMonth: dto.dayOfMonth,
        holidayAdjustment: dto.holidayAdjustment ?? FinanceRecurringHolidayAdjustment.NONE,
        note: dto.note,
        requireConfirm: dto.requireConfirm ?? true,
      },
    });
  }

  async update(userId: string, spaceId: string, id: string, dto: UpdateFinanceRecurringTransactionDto) {
    assertAmountInRange(dto.amount);
    await this.access.assertPersonalSpace(userId, spaceId);
    const existing = await this.getOrThrow(spaceId, id);
    const merged = {
      type: dto.type ?? existing.type,
      accountId: dto.accountId ?? existing.accountId,
      toAccountId: dto.toAccountId !== undefined ? dto.toAccountId : existing.toAccountId,
      categoryId: dto.categoryId !== undefined ? dto.categoryId : existing.categoryId,
    };
    await this.transactions.validate(spaceId, merged);
    return this.prisma.financeRecurringTransaction.update({
      where: { id },
      data: {
        type: merged.type,
        accountId: merged.accountId,
        toAccountId: merged.type === FinanceTransactionType.TRANSFER ? merged.toAccountId : null,
        categoryId: merged.type === FinanceTransactionType.TRANSFER ? null : merged.categoryId,
        ...(dto.amount !== undefined && { amount: dto.amount }),
        ...(dto.dayOfMonth !== undefined && { dayOfMonth: dto.dayOfMonth }),
        ...(dto.holidayAdjustment !== undefined && { holidayAdjustment: dto.holidayAdjustment }),
        ...(dto.note !== undefined && { note: dto.note }),
        ...(dto.active !== undefined && { active: dto.active }),
        ...(dto.requireConfirm !== undefined && { requireConfirm: dto.requireConfirm }),
      },
    });
  }

  async remove(userId: string, spaceId: string, id: string) {
    await this.access.assertPersonalSpace(userId, spaceId);
    await this.getOrThrow(spaceId, id);
    await this.prisma.financeRecurringTransaction.delete({ where: { id } });
  }

  private async getOrThrow(spaceId: string, id: string) {
    const row = await this.prisma.financeRecurringTransaction.findUnique({ where: { id } });
    if (!row || row.spaceId !== spaceId) {
      throw new NotFoundException('Recurring transaction not found');
    }
    return row;
  }

  /** Once a day: any active recurring entry whose effective trigger date —
   * `dayOfMonth` clamped to the month's actual last day, then shifted by
   * `holidayAdjustment` if that date falls on a weekend or Taiwan holiday —
   * matches today, and hasn't already fired this month, gets processed. Runs
   * daily rather than checking "is today the day" once a month so a
   * missed run (e.g. Render's free tier asleep) still catches up the next
   * time it wakes, as long as that's still within the same month. */
  // 2026-11-27：原本只在早上 9 點跑、而且只認「剛好扣款日當天」，伺服器睡著
  // 就整個月漏掉（使用者 11/25 的沒記）。改成每小時＋開機都檢查，扣款日
  // 當天或之後還沒跑過就補（見 dueTriggerDate），補記的日期用扣款日。
  // 早上 9 點前不跑，維持原本「9 點記帳、發 LINE」的習慣。
  async onApplicationBootstrap() {
    setTimeout(() => void this.processDueRecurringTransactions(), 30_000);
  }

  @Cron(CronExpression.EVERY_HOUR, { timeZone: 'Asia/Taipei' })
  async processDueRecurringTransactions() {
    const now = new Date();
    if (taipeiHour(now) < 9) return;
    const todayKey = taipeiDateKey(now);
    const currentMonth = todayKey.slice(0, 7);

    const candidates = await this.prisma.financeRecurringTransaction.findMany({
      where: {
        active: true,
        OR: [{ lastTriggeredMonth: null }, { lastTriggeredMonth: { not: currentMonth } }],
      },
      include: { account: true, toAccount: true, category: true },
    });

    for (const r of candidates) {
      const triggerDate = dueTriggerDate(
        todayKey,
        r.dayOfMonth,
        r.holidayAdjustment,
        r.lastTriggeredMonth,
        taipeiDateKey(r.createdAt),
      );
      if (!triggerDate) continue;

      // 先搶下「這個月已處理」，開機檢查跟每小時排程同時跑也不會記兩筆。
      const claimed = await this.prisma.financeRecurringTransaction.updateMany({
        where: { id: r.id, OR: [{ lastTriggeredMonth: null }, { lastTriggeredMonth: { not: currentMonth } }] },
        data: { lastTriggeredMonth: currentMonth },
      });
      if (claimed.count === 0) continue;

      try {
        // 2026-12-03：補記過去日期的帳之前，先看這個帳戶在扣款日當天或之後
        // 有沒有平帳過——平帳填的是「實際有多少」，那筆錢早就算進去了，
        // 再補一筆會重複（平帳後補跑又記了平帳日以前的定期收入，餘額憑空多出來）。
        // 這種情況只標記這個月已處理、發 LINE 說明。
        const reconciled = await this.reconciledOnOrAfter(r, triggerDate);
        if (reconciled) {
          const label = r.note || this.describe(r);
          await this.lineNotifier
            .notifyBySpace(
              r.spaceId,
              `🔔 定期交易「${label}」${dayLabel(triggerDate)} 這筆沒有補記：` +
                `你 ${dayLabel(reconciled.date)} 平帳過「${reconciled.accountName}」，那時的餘額已經包含它了。`,
            )
            .catch((error) => this.logger.error(`定期交易 ${r.id} 略過補記但 LINE 通知失敗`, error));
          continue;
        }
        if (r.requireConfirm) await this.confirmations.open(r, triggerDate, todayKey);
        else await this.fire(r, triggerDate);
      } catch (error) {
        this.logger.error(`定期交易 ${r.id} 處理失敗`, error);
        await this.prisma.financeRecurringTransaction
          .update({ where: { id: r.id }, data: { lastTriggeredMonth: r.lastTriggeredMonth } })
          .catch(() => undefined);
      }
    }

    // 要確認的：還沒按「已扣款」的，每天早上再問一次。
    await this.confirmations.askAgainDue(todayKey).catch((error) => this.logger.error('定期交易待確認再問失敗', error));
  }

  /** 這筆定期交易動到的帳戶（轉帳的話兩邊都算），在扣款日當天或之後有沒有平帳紀錄。 */
  private reconciledOnOrAfter(r: RecurringWithRelations, triggerDate: Date) {
    return findReconciliationOnOrAfter(this.prisma, r.spaceId, [r.accountId, ...(r.toAccountId ? [r.toAccountId] : [])], triggerDate);
  }

  private async fire(r: RecurringWithRelations, triggerDate: Date) {
    const label = r.note ?? this.describe(r);

    if (r.amount != null) {
      const recordedAt = triggerDate;
      await this.prisma.financeTransaction.create({
        data: {
          spaceId: r.spaceId,
          type: r.type,
          amount: r.amount,
          accountId: r.accountId,
          toAccountId: r.toAccountId,
          categoryId: r.categoryId,
          date: recordedAt,
          note: r.note ?? undefined,
        },
      });
      const balance = await this.accounts.balanceOf(r.spaceId, r.accountId).catch(() => null);
      // 已經記好了：LINE 發不出去只記 log，不要讓外面把「這個月已處理」退回去又記一筆。
      await this.lineNotifier
        .notifyBySpace(
          r.spaceId,
          recurringRecordedMessage({
            label,
            type: r.type,
            amount: r.amount,
            accountName: r.account.name,
            toAccountName: r.toAccount?.name,
            date: recordedAt,
            balance,
          }),
        )
        .catch((error) => this.logger.error(`定期交易 ${r.id} 已記帳但 LINE 通知失敗`, error));
    } else {
      await this.lineNotifier.notifyBySpace(r.spaceId, `🔔 定期提醒：該處理「${label}」了，記得到元序記一筆。`);
    }
  }

  private describe(r: RecurringWithRelations): string {
    if (r.type === FinanceTransactionType.TRANSFER) {
      return `${r.account.name} → ${r.toAccount?.name ?? ''}`;
    }
    return r.category?.name ?? (r.type === FinanceTransactionType.INCOME ? '收入' : '支出');
  }
}
