import { BadRequestException } from '@nestjs/common';

/** 單筆金額上限（2026-12-20 實測報告第 3 項：支出打成 999 億也照收，早報、預算、
 * 回顧、健檢全被那一筆弄亂）。個人記帳一筆超過 1 億幾乎一定是多打了 0。 */
export const MAX_AMOUNT = 100_000_000;
export const AMOUNT_TOO_LARGE = '金額超過 1 億，請確認是不是多打了 0';

export function assertAmountInRange(amount: number | null | undefined) {
  if (amount != null && amount > MAX_AMOUNT) throw new BadRequestException(AMOUNT_TOO_LARGE);
}
