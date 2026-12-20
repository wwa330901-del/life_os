import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { needClaudeKey } from '../ai/claude';
import { taipeiDateKey } from '../common/taipei-date';
import { FinanceTransactionsService } from './finance-transactions.service';
import { FinanceAccountsService } from './finance-accounts.service';
import { ReceiptReaderService, receiptNote, type Receipt } from './receipt-reader.service';
import { FinanceAccountType, FinanceCategoryKind, FinanceTransactionType } from '../../generated/prisma/client.js';

export interface ReceiptAnalysis {
  amount: number;
  /** YYYY-MM-DD；收據上看不到或寫的是未來，就用今天。 */
  date: string;
  merchant: string | null;
  items: string | null;
  paymentMethod: string | null;
  categoryId: string | null;
  categoryName: string | null;
  note: string | null;
}

export const NOT_A_RECEIPT = '看不出這是收據或發票，請拍清楚一點（金額要看得到）。';

const money = (n: number) => Math.round(n).toLocaleString('en-US');
const dayLabel = (key: string) => `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;

/** 收據上的付款方式 → 先列哪一類帳戶。 */
export function preferredAccountType(paymentMethod: string | null): FinanceAccountType | null {
  if (!paymentMethod) return null;
  if (/信用卡|刷卡|visa|master|jcb/i.test(paymentMethod)) return FinanceAccountType.CREDIT_CARD;
  if (/現金/.test(paymentMethod)) return FinanceAccountType.CASH;
  return null;
}

/** 帳戶按鈕的順序：跟收據付款方式同一類的排前面，其他照原本順序。 */
export function orderAccounts<T extends { type: FinanceAccountType }>(accounts: T[], paymentMethod: string | null): T[] {
  const preferred = preferredAccountType(paymentMethod);
  if (!preferred) return accounts;
  return [...accounts.filter((a) => a.type === preferred), ...accounts.filter((a) => a.type !== preferred)];
}

/** 把讀到的日期收斂成能記帳的日期：沒有或在未來就用今天。 */
export function receiptDate(read: string | null, todayKey: string): string {
  return read && read <= todayKey ? read : todayKey;
}

export function receiptQuestionText(a: ReceiptAnalysis): string {
  const lines = [`🧾 ${a.merchant ?? '收據'} ${money(a.amount)} 元`];
  if (a.items) lines.push(`買了：${a.items}`);
  lines.push(`日期：${dayLabel(a.date)}｜分類：${a.categoryName ?? '未分類（記好後可以到 App 改）'}`);
  if (a.paymentMethod) lines.push(`收據上寫：${a.paymentMethod}`);
  lines.push('', '記在哪個帳戶？');
  return lines.join('\n');
}

/** 拍收據記帳（2026-12-20）：讀收據、存草稿，按了帳戶才記帳。LINE 和 App 共用。 */
@Injectable()
export class FinanceReceiptService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reader: ReceiptReaderService,
    private readonly users: UsersService,
    private readonly transactions: FinanceTransactionsService,
    private readonly accounts: FinanceAccountsService,
  ) {}

  /** 能直接記帳的支出分類（有子分類的母分類不能記）。 */
  private async leafExpenseCategories(spaceId: string) {
    const rows = await this.prisma.financeCategory.findMany({
      where: { spaceId, kind: FinanceCategoryKind.EXPENSE },
      include: { _count: { select: { children: true } } },
      orderBy: { sortOrder: 'asc' },
    });
    return rows.filter((c) => c._count.children === 0);
  }

  /** LINE 用：使用者自己的空間（記帳都在這裡）。 */
  async spaceIdOf(userId: string): Promise<string | null> {
    return (await this.prisma.space.findUnique({ where: { ownerUserId: userId } }))?.id ?? null;
  }

  async apiKeyOf(userId: string): Promise<string> {
    const key = (await this.users.findById(userId))?.claudeApiKey;
    if (!key) throw new BadRequestException(needClaudeKey('拍收據記帳'));
    return key;
  }

  /** null＝不是收據。沒有 AI 金鑰會丟 BadRequest；AI 額度問題丟 AiUnavailableError。 */
  async analyze(userId: string, spaceId: string, image: Buffer, mimeType: string, apiKey?: string): Promise<ReceiptAnalysis | null> {
    const key = apiKey ?? (await this.apiKeyOf(userId));
    const categories = await this.leafExpenseCategories(spaceId);
    const receipt = await this.reader.read(userId, key, image, mimeType, categories.map((c) => c.name));
    return receipt ? this.toAnalysis(receipt, categories) : null;
  }

  private toAnalysis(r: Receipt, categories: { id: string; name: string }[]): ReceiptAnalysis {
    const category = r.category ? categories.find((c) => c.name === r.category) : undefined;
    return {
      amount: r.total,
      date: receiptDate(r.date, taipeiDateKey(new Date())),
      merchant: r.merchant,
      items: r.items,
      paymentMethod: r.paymentMethod,
      categoryId: category?.id ?? null,
      categoryName: category?.name ?? null,
      note: receiptNote(r),
    };
  }

  /** LINE：存草稿，回傳草稿 id 和要列成按鈕的帳戶。 */
  async createDraft(userId: string, spaceId: string, a: ReceiptAnalysis) {
    // 順手清掉 30 天前的草稿（沒按的就不要了）。
    await this.prisma.financeReceiptDraft.deleteMany({
      where: { userId, createdAt: { lt: new Date(Date.now() - 30 * 86_400_000) } },
    });
    const draft = await this.prisma.financeReceiptDraft.create({
      data: {
        userId,
        spaceId,
        amount: a.amount,
        date: new Date(a.date),
        categoryId: a.categoryId,
        note: a.note,
      },
    });
    const accounts = await this.prisma.financeAccount.findMany({ where: { spaceId }, orderBy: { sortOrder: 'asc' } });
    return { draftId: draft.id, accounts: orderAccounts(accounts, a.paymentMethod) };
  }

  /** 按了帳戶：記帳，回傳要給使用者看的文字。 */
  async useDraft(userId: string, draftId: string, accountId: string): Promise<string> {
    const draft = await this.prisma.financeReceiptDraft.findFirst({ where: { id: draftId, userId } });
    if (!draft) return '這張收據找不到了，請再傳一次照片。';
    if (draft.usedAt) return '這張收據已經處理過了，不會重複記。';
    const claimed = await this.prisma.financeReceiptDraft.updateMany({
      where: { id: draftId, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) return '這張收據已經處理過了，不會重複記。';
    try {
      await this.transactions.create(userId, draft.spaceId, {
        type: FinanceTransactionType.EXPENSE,
        amount: draft.amount,
        accountId,
        categoryId: draft.categoryId ?? undefined,
        date: draft.date.toISOString().slice(0, 10),
        note: draft.note ?? undefined,
      });
    } catch (error) {
      await this.prisma.financeReceiptDraft.update({ where: { id: draftId }, data: { usedAt: null } }).catch(() => undefined);
      throw error;
    }
    const [account, category, balance] = await Promise.all([
      this.prisma.financeAccount.findUnique({ where: { id: accountId } }),
      draft.categoryId ? this.prisma.financeCategory.findUnique({ where: { id: draft.categoryId } }) : null,
      this.accounts.balanceOf(draft.spaceId, accountId).catch(() => null),
    ]);
    const dateKey = draft.date.toISOString().slice(0, 10);
    const lines = [
      `✅ 記好了：${draft.note ?? '收據'} ${money(draft.amount)} 元`,
      `${category?.name ?? '未分類'}｜${account?.name ?? ''}｜${dayLabel(dateKey)}`,
    ];
    if (balance != null && account) lines.push(`${account.name}現在：${money(balance)}`);
    return lines.join('\n');
  }

  async cancelDraft(userId: string, draftId: string): Promise<string> {
    await this.prisma.financeReceiptDraft.updateMany({ where: { id: draftId, userId, usedAt: null }, data: { usedAt: new Date() } });
    return '好，這張不記。';
  }
}
