import { FinanceRecurringTransactionsService } from './finance-recurring-transactions.service';

// 2026-12-03：平帳之後補跑定期交易不能再補記平帳日以前的帳（會重複算）。
describe('定期交易補跑遇到平帳', () => {
  const recurring = {
    id: 'r1',
    spaceId: 's1',
    type: 'INCOME',
    amount: 1000,
    note: '收入',
    dayOfMonth: 5,
    holidayAdjustment: 'NONE',
    active: true,
    requireConfirm: false,
    accountId: 'a1',
    toAccountId: null,
    categoryId: null,
    lastTriggeredMonth: '2026-10',
    createdAt: new Date('2026-10-01T00:00:00Z'),
    account: { name: '銀行帳戶' },
    toAccount: null,
    category: null,
  };

  function setup(reconciliation: unknown, requireConfirm = false) {
    const created: unknown[] = [];
    const messages: string[] = [];
    const prisma = {
      financeRecurringTransaction: {
        findMany: jest.fn().mockResolvedValue([{ ...recurring, requireConfirm }]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
      financeReconciliation: { findFirst: jest.fn().mockResolvedValue(reconciliation) },
      financeTransaction: { create: jest.fn((args) => (created.push(args.data), Promise.resolve({}))) },
    };
    const line = { notifyBySpace: jest.fn((_s: string, m: string) => (messages.push(m), Promise.resolve())) };
    const accounts = { balanceOf: jest.fn().mockResolvedValue(1000) };
    const confirmations = { open: jest.fn().mockResolvedValue(undefined), askAgainDue: jest.fn().mockResolvedValue(undefined) };
    const service = new FinanceRecurringTransactionsService(
      prisma as never,
      {} as never,
      {} as never,
      line as never,
      accounts as never,
      confirmations as never,
    );
    return { service, prisma, created, messages, confirmations };
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-11-27T07:00:00Z') }); // 台北 15:00
  });
  afterEach(() => jest.useRealTimers());

  it('扣款日之後平帳過：不補記，發 LINE 說明', async () => {
    const { service, prisma, created, messages } = setup({
      date: new Date('2026-11-23T00:00:00Z'),
      account: { name: '銀行帳戶' },
    });
    await service.processDueRecurringTransactions();
    expect(created).toHaveLength(0);
    expect(prisma.financeReconciliation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ accountId: { in: ['a1'] }, date: { gte: new Date('2026-11-05T00:00:00Z') } }),
      }),
    );
    expect(messages[0]).toContain('11/5 這筆沒有補記');
    expect(messages[0]).toContain('11/23 平帳過「銀行帳戶」');
  });

  it('沒有平帳：照常補記扣款日那天', async () => {
    const { service, created } = setup(null);
    await service.processDueRecurringTransactions();
    expect(created).toHaveLength(1);
    expect((created[0] as { date: Date }).date.toISOString().slice(0, 10)).toBe('2026-11-05');
  });

  it('要先確認的（2026-12-20）：不直接記帳，改成建待確認問使用者', async () => {
    const { service, created, confirmations } = setup(null, true);
    await service.processDueRecurringTransactions();
    expect(created).toHaveLength(0);
    expect(confirmations.open).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }), new Date('2026-11-05T00:00:00Z'), '2026-11-27');
    expect(confirmations.askAgainDue).toHaveBeenCalledWith('2026-11-27');
  });
});
