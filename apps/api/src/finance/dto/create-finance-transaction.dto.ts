import { IsDateString, IsEnum, IsNumber, IsOptional, IsString, Min, Max } from 'class-validator';
import { AMOUNT_TOO_LARGE, MAX_AMOUNT } from '../amount-limit';
import { FinanceTransactionType } from '../../../generated/prisma/client.js';

export class CreateFinanceTransactionDto {
  @IsEnum(FinanceTransactionType)
  type: FinanceTransactionType;

  @IsNumber()
  @Min(0.01)
  @Max(MAX_AMOUNT, { message: AMOUNT_TOO_LARGE })
  amount: number;

  @IsString()
  accountId: string;

  /// Only meaningful (and required) when `type` is TRANSFER.
  @IsOptional()
  @IsString()
  toAccountId?: string;

  /// Ignored when `type` is TRANSFER.
  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsDateString()
  date: string;

  @IsOptional()
  @IsString()
  note?: string;
}
