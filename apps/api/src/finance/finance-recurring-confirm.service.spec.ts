import { FinanceRecurringConfirmService } from './finance-recurring-confirm.service';

// 定期交易先確認再記帳（2026-12-20）：沒確認的每天早上再問一次，同一天不重問。
describe('FinanceRecurringConfirmService.askAgainDue', () => {
  const recurring = {
    id: 'r1',
    spaceId: 's1',
    type: 'EXPENSE',
    amount: 15000,
    note: '房租',
    accountId: 'a1',
    toAccountId: null,
    categoryId: null,
    active: true,
    account: { name: '台新' },
    toAccount: null,
    category: null,
  };

  function setup(rows: unknown[], claimedCount = 1) {
    const prisma = {
      financeRecurringPending: {
        findMany: jest.fn().mockResolvedValue(rows),
        updateMany: jest.fn().mockResolvedValue({ count: claimedCount }),
      },
    };
    const sent: { text: string; buttons: { label: string }[] }[] = [];
    const line = { notifyBySpace: jest.fn((_s: string, text: string, buttons: { label: string }[]) => (sent.push({ text, buttons }), Promise.resolve())) };
    const service = new FinanceRecurringConfirmService(prisma as never, line as never, {} as never, {} as never);
    return { service, prisma, sent };
  }

  it('昨天問過還沒確認：今天再問，訊息寫已經過了幾天', async () => {
    const { service, prisma, sent } = setup([
      { id: 'p1', recurringId: 'r1', spaceId: 's1', dueDate: new Date('2026-12-05T00:00:00Z'), status: 'PENDING', lastAskedDate: '2026-12-19', recurring },
    ]);
    await service.askAgainDue('2026-12-20');
    expect(prisma.financeRecurringPending.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: 'PENDING', recurring: { active: true } }) }),
    );
    expect(prisma.financeRecurringPending.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', status: 'PENDING', lastAskedDate: '2026-12-19' },
      data: { lastAskedDate: '2026-12-20' },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('房租 15,000');
    expect(sent[0].text).toContain('已經過了 15 天');
    expect(sent[0].buttons.map((b) => b.label)).toEqual(['已扣款', '金額不一樣', '還沒', '這期沒有']);
  });

  it('另一個排程搶先問過了：不重複發', async () => {
    const { service, sent } = setup(
      [{ id: 'p1', recurringId: 'r1', spaceId: 's1', dueDate: new Date('2026-12-05T00:00:00Z'), status: 'PENDING', lastAskedDate: '2026-12-19', recurring }],
      0,
    );
    await service.askAgainDue('2026-12-20');
    expect(sent).toHaveLength(0);
  });
});
