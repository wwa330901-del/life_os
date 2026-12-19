import { IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { AMOUNT_TOO_LARGE, MAX_AMOUNT } from '../../finance/amount-limit';
import { FinanceRecurringHolidayAdjustment } from '../../../generated/prisma/client.js';

export class UpdateStockRecurringInvestmentDto {
  @IsOptional()
  @IsString()
  stockCode?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  dayOfMonth?: number;

  @IsOptional()
  @IsEnum(FinanceRecurringHolidayAdjustment)
  holidayAdjustment?: FinanceRecurringHolidayAdjustment;

  @IsOptional()
  @IsString()
  accountId?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(MAX_AMOUNT, { message: AMOUNT_TOO_LARGE })
  monthlyAmount?: number;
}
