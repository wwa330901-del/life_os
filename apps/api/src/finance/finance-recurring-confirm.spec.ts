import { parseAmountReply, parseRecurringPostback, recurringAskButtons, recurringAskText } from './finance-recurring-confirm';

describe('定期交易先確認再記帳', () => {
  const base = {
    pendingId: 'p1',
    label: '房租',
    type: 'EXPENSE',
    amount: 15000,
    accountName: '台新',
    dueDate: new Date('2026-12-05T00:00:00Z'),
    todayKey: '2026-12-05',
  };

  it('當天問：金額、帳戶、日期，沒有「已經過了」', () => {
    const text = recurringAskText(base);
    expect(text).toContain('房租 15,000');
    expect(text).toContain('台新，12/5');
    expect(text).toContain('扣款了嗎？');
    expect(text).not.toContain('已經過了');
  });

  it('隔幾天再問：寫已經過了幾天；收入用「入帳」', () => {
    const text = recurringAskText({ ...base, type: 'INCOME', label: '薪水', todayKey: '2026-12-08' });
    expect(text).toContain('（已經過了 3 天）');
    expect(text).toContain('入帳了嗎？');
  });

  it('金額不固定：要輸入金額的按鈕', () => {
    expect(recurringAskText({ ...base, amount: null })).toContain('輸入金額');
    expect(recurringAskButtons('p1', 'EXPENSE', false).map((b) => b.label)).toEqual(['已扣款，輸入金額', '還沒', '這期沒有']);
    expect(recurringAskButtons('p1', 'EXPENSE', true).map((b) => b.data)).toEqual([
      'rec:paid:p1',
      'rec:diff:p1',
      'rec:later:p1',
      'rec:skip:p1',
    ]);
  });

  it('按鈕資料解析', () => {
    expect(parseRecurringPostback('rec:paid:6f1c-ab')).toEqual({ action: 'paid', pendingId: '6f1c-ab' });
    expect(parseRecurringPostback('rec:bogus:1')).toBeNull();
    expect(parseRecurringPostback('todo:done:1')).toBeNull();
  });

  it('金額回覆：只收單純的金額', () => {
    expect(parseAmountReply('1520')).toBe(1520);
    expect(parseAmountReply('1,520')).toBe(1520);
    expect(parseAmountReply('1520元')).toBe(1520);
    expect(parseAmountReply('NT$ 1,520')).toBe(1520);
    expect(parseAmountReply('99.5')).toBe(99.5);
    expect(parseAmountReply('0')).toBeNull();
    expect(parseAmountReply('午餐 120')).toBeNull();
    expect(parseAmountReply('12,34')).toBeNull();
  });
});
