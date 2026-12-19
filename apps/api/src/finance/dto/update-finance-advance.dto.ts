import { IsDateString, IsNumber, IsOptional, IsString, Min, MinLength, Max } from 'class-validator';
import { AMOUNT_TOO_LARGE, MAX_AMOUNT } from '../amount-limit';

export class UpdateFinanceAdvanceDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  title?: string;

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
}
