import { IsNumber, IsOptional, Max, Min } from 'class-validator';
import { AMOUNT_TOO_LARGE, MAX_AMOUNT } from '../amount-limit';

export class ConfirmRecurringPendingDto {
  /** 實際金額；不給就用定期交易設定的金額。 */
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(MAX_AMOUNT, { message: AMOUNT_TOO_LARGE })
  amount?: number;
}
