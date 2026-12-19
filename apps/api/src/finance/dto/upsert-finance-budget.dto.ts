import { IsNumber, IsString, Min, Max } from 'class-validator';
import { AMOUNT_TOO_LARGE, MAX_AMOUNT } from '../amount-limit';

export class UpsertFinanceBudgetDto {
  @IsString()
  categoryId: string;

  @IsNumber()
  @Min(0)
  @Max(MAX_AMOUNT, { message: AMOUNT_TOO_LARGE })
  monthlyAmount: number;
}
