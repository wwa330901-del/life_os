import { parseReceipt, receiptNote, receiptPrompt } from './receipt-reader.service';
import { orderAccounts, receiptDate, receiptQuestionText } from './finance-receipt.service';

describe('parseReceipt', () => {
  it('reads a receipt', () => {
    const r = parseReceipt(
      JSON.stringify({ isReceipt: true, merchant: '星巴克', total: 155.4, date: '2026-10-01', items: '拿鐵、可頌', paymentMethod: '信用卡', category: '餐飲' }),
      ['餐飲', '交通'],
    );
    expect(r).toEqual({ merchant: '星巴克', total: 155, date: '2026-10-01', items: '拿鐵、可頌', paymentMethod: '信用卡', category: '餐飲' });
  });

  it('treats non-receipts and receipts without an amount as not a receipt', () => {
    expect(parseReceipt(JSON.stringify({ isReceipt: false }))).toBeNull();
    expect(parseReceipt(JSON.stringify({ isReceipt: true, merchant: '全家' }))).toBeNull();
    expect(parseReceipt(JSON.stringify({ isReceipt: true, total: 0 }))).toBeNull();
    expect(parseReceipt(undefined)).toBeNull();
  });

  it('drops a malformed date, blank fields and a category that is not one of the user\'s', () => {
    const r = parseReceipt(JSON.stringify({ isReceipt: true, total: 80, date: '115/10/01', merchant: ' ', category: '吃喝玩樂' }), ['餐飲']);
    expect(r).toEqual({ merchant: null, total: 80, date: null, items: null, paymentMethod: null, category: null });
  });

  it('asks for a category only when the user has categories', () => {
    expect(receiptPrompt(['餐飲', '交通'])).toContain('餐飲、交通');
    expect(receiptPrompt([])).not.toContain('category');
  });
});

describe('拍收據記帳', () => {
  it('備註：店家＋買了什麼', () => {
    expect(receiptNote({ merchant: '全家', items: '拿鐵' })).toBe('全家：拿鐵');
    expect(receiptNote({ merchant: '全家', items: null })).toBe('全家');
    expect(receiptNote({ merchant: null, items: null })).toBeNull();
  });

  it('日期：沒讀到或在未來就用今天', () => {
    expect(receiptDate('2026-12-18', '2026-12-20')).toBe('2026-12-18');
    expect(receiptDate('2027-01-02', '2026-12-20')).toBe('2026-12-20');
    expect(receiptDate(null, '2026-12-20')).toBe('2026-12-20');
  });

  it('帳戶按鈕：收據寫刷卡就把信用卡排前面', () => {
    const accounts = [
      { name: '現金', type: 'CASH' as const },
      { name: '玉山', type: 'BANK' as const },
      { name: '國泰卡', type: 'CREDIT_CARD' as const },
    ];
    expect(orderAccounts(accounts, 'VISA 信用卡').map((a) => a.name)).toEqual(['國泰卡', '現金', '玉山']);
    expect(orderAccounts(accounts, '現金').map((a) => a.name)).toEqual(['現金', '玉山', '國泰卡']);
    expect(orderAccounts(accounts, null).map((a) => a.name)).toEqual(['現金', '玉山', '國泰卡']);
  });

  it('問帳戶的訊息', () => {
    const text = receiptQuestionText({
      amount: 1234,
      date: '2026-12-05',
      merchant: '全家',
      items: '拿鐵',
      paymentMethod: null,
      categoryId: null,
      categoryName: null,
      note: '全家：拿鐵',
    });
    expect(text).toContain('🧾 全家 1,234 元');
    expect(text).toContain('日期：12/5｜分類：未分類');
    expect(text).toContain('記在哪個帳戶？');
    expect(text).not.toContain('收據上寫');
  });
});
