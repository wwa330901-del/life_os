import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { FinanceRecurringTransactionsService } from './finance-recurring-transactions.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/jwt-payload';
import { CreateFinanceRecurringTransactionDto } from './dto/create-finance-recurring-transaction.dto';
import { UpdateFinanceRecurringTransactionDto } from './dto/update-finance-recurring-transaction.dto';
import { FinanceRecurringConfirmService } from './finance-recurring-confirm.service';
import { FinanceAccessService } from './finance-access.service';
import { ConfirmRecurringPendingDto } from './dto/confirm-recurring-pending.dto';

@UseGuards(JwtAuthGuard)
@Controller('spaces/:spaceId/finance/recurring-transactions')
export class FinanceRecurringTransactionsController {
  constructor(
    private readonly service: FinanceRecurringTransactionsService,
    private readonly confirmations: FinanceRecurringConfirmService,
    private readonly access: FinanceAccessService,
  ) {}

  /** 到了扣款日、還沒按「已扣款」的（2026-12-20）。 */
  @Get('pending')
  async pending(@CurrentUser() user: AuthenticatedUser, @Param('spaceId') spaceId: string) {
    await this.access.assertPersonalSpace(user.id, spaceId);
    return this.confirmations.listPending(spaceId);
  }

  /** 已扣款：記帳；amount 不給就用設定的金額。 */
  @Post('pending/:id/confirm')
  async confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body() dto: ConfirmRecurringPendingDto,
  ) {
    await this.access.assertPersonalSpace(user.id, spaceId);
    return this.confirmations.confirm(spaceId, id, dto.amount);
  }

  /** 這期沒有：不記也不再問。 */
  @Post('pending/:id/skip')
  async skip(@CurrentUser() user: AuthenticatedUser, @Param('spaceId') spaceId: string, @Param('id') id: string) {
    await this.access.assertPersonalSpace(user.id, spaceId);
    return { message: await this.confirmations.skip(spaceId, id) };
  }

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Param('spaceId') spaceId: string) {
    return this.service.list(user.id, spaceId);
  }

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('spaceId') spaceId: string,
    @Body() dto: CreateFinanceRecurringTransactionDto,
  ) {
    return this.service.create(user.id, spaceId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body() dto: UpdateFinanceRecurringTransactionDto,
  ) {
    return this.service.update(user.id, spaceId, id, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    return this.service.remove(user.id, spaceId, id);
  }
}
