import { IsDateString, IsEnum, IsNumber, IsOptional, IsString, Min, Max } from 'class-validator';
import { AMOUNT_TOO_LARGE, MAX_AMOUNT } from '../amount-limit';
import { FinanceTransactionType } from '../../../generated/prisma/client.js';

export class UpdateFinanceTransactionDto {
  @IsOptional()
  @IsEnum(FinanceTransactionType)
  type?: FinanceTransactionType;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(MAX_AMOUNT, { message: AMOUNT_TOO_LARGE })
  amount?: number;

  @IsOptional()
  @IsString()
  accountId?: string;

  @IsOptional()
  @IsString()
  toAccountId?: string;

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @IsString()
  note?: string;
}
