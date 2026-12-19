import { IsDateString, IsNumber, IsOptional, IsString, Min, Max } from 'class-validator';
import { AMOUNT_TOO_LARGE, MAX_AMOUNT } from '../amount-limit';

export class CreateFinanceAdvanceRepaymentDto {
  @IsNumber()
  @Min(0.01)
  @Max(MAX_AMOUNT, { message: AMOUNT_TOO_LARGE })
  amount: number;

  @IsString()
  accountId: string;

  @IsDateString()
  date: string;

  @IsOptional()
  @IsString()
  note?: string;
}
