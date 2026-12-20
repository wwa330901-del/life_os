// 定期交易「先確認再記帳」（2026-12-20）的文字、按鈕、金額判讀——純函式，方便測試。

export interface RecurringAskInfo {
  pendingId: string;
  label: string;
  type: string; // INCOME | EXPENSE | TRANSFER
  /** null＝每期金額不固定（水電費），要使用者輸入。 */
  amount: number | null;
  accountName: string;
  toAccountName?: string | null;
  /** 扣款日（UTC 午夜）。 */
  dueDate: Date;
  /** 台北今天 YYYY-MM-DD，算「已經過了幾天」。 */
  todayKey: string;
}

export interface ConfirmButton {
  label: string;
  data: string;
}

const money = (n: number) => Math.round(n).toLocaleString('en-US');
const dayLabel = (d: Date) => `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;

/** 「扣款」「入帳」「轉帳」——問句和按鈕都用同一個動詞。 */
export function recurringVerb(type: string): string {
  if (type === 'INCOME') return '入帳';
  if (type === 'TRANSFER') return '轉帳';
  return '扣款';
}

export function recurringAskText(info: RecurringAskInfo): string {
  const verb = recurringVerb(info.type);
  const where = info.type === 'TRANSFER' ? `${info.accountName} → ${info.toAccountName ?? ''}` : info.accountName;
  const amountText = info.amount != null ? ` ${money(info.amount)}` : '';
  const due = Date.parse(`${info.todayKey}T00:00:00Z`);
  const late = Math.round((due - info.dueDate.getTime()) / 86_400_000);
  const lines = [
    `🔁 定期交易：${info.label}${amountText}`,
    `${where}，${dayLabel(info.dueDate)}${late > 0 ? `（已經過了 ${late} 天）` : ''}`,
    '',
  ];
  if (info.amount != null) {
    lines.push(`${verb}了嗎？確認有${verb}再按「已${verb}」，我才會記帳。`);
  } else {
    lines.push(`${verb}了嗎？這筆每期金額不一樣，按「已${verb}，輸入金額」後打實際金額。`);
  }
  lines.push('還沒的話按「還沒」，明天再問你。');
  return lines.join('\n');
}

export function recurringAskButtons(pendingId: string, type: string, hasAmount: boolean): ConfirmButton[] {
  const verb = recurringVerb(type);
  const buttons: ConfirmButton[] = hasAmount
    ? [
        { label: `已${verb}`, data: `rec:paid:${pendingId}` },
        { label: '金額不一樣', data: `rec:diff:${pendingId}` },
      ]
    : [{ label: `已${verb}，輸入金額`, data: `rec:diff:${pendingId}` }];
  buttons.push({ label: '還沒', data: `rec:later:${pendingId}` }, { label: '這期沒有', data: `rec:skip:${pendingId}` });
  return buttons;
}

export type RecurringAction = 'paid' | 'diff' | 'later' | 'skip';

export function parseRecurringPostback(data: string): { action: RecurringAction; pendingId: string } | null {
  const m = /^rec:(paid|diff|later|skip):([\w-]+)$/.exec(data);
  return m ? { action: m[1] as RecurringAction, pendingId: m[2] } : null;
}

/** 按了「金額不一樣」之後打的金額：「1520」「1,520」「1520元」「$1,520」「NT$1520」。
 * 不是單純一個金額（例如一句話）就回 null，那句話照一般訊息處理。 */
export function parseAmountReply(text: string): number | null {
  const cleaned = text.trim().replace(/^(NT\$|NTD|\$)\s*/i, '').replace(/\s*(元|塊|NTD)$/i, '');
  if (!/^\d{1,3}(,\d{3})+(\.\d+)?$|^\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned.replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}
