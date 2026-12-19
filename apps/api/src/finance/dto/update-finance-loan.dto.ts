import { IsDateString, IsNumber, IsOptional, IsString, Min, MinLength, Max } from 'class-validator';
import { AMOUNT_TOO_LARGE, MAX_AMOUNT } from '../amount-limit';
import { LoanInstallmentFields } from './loan-installment-fields';

export class UpdateFinanceLoanDto extends LoanInstallmentFields {
  @IsOptional()
  @IsString()
  @MinLength(1)
  counterpartyName?: string;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(MAX_AMOUNT, { message: AMOUNT_TOO_LARGE })
  amount?: number;

  @IsOptional()
  @IsString()
  accountId?: string;

  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @IsString()
  note?: string;

  /// 約定還款日 YYYY-MM-DD；null＝清掉。
  @IsOptional()
  @IsDateString()
  dueDate?: string | null;
}
