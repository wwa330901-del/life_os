import { Module } from '@nestjs/common';
import { SpacesModule } from '../spaces/spaces.module';
import { LineNotifierModule } from '../line-notifier/line-notifier.module';
import { UsersModule } from '../users/users.module';
import { FriendsModule } from '../friends/friends.module';
import { FinanceAccessService } from './finance-access.service';
import { FinanceAccountsController } from './finance-accounts.controller';
import { FinanceAccountsService } from './finance-accounts.service';
import { FinanceCategoriesController } from './finance-categories.controller';
import { FinanceCategoriesService } from './finance-categories.service';
import { FinanceTransactionsController } from './finance-transactions.controller';
import { FinanceTransactionsService } from './finance-transactions.service';
import { FinanceBudgetsController } from './finance-budgets.controller';
import { FinanceBudgetsService } from './finance-budgets.service';
import { FinanceRecurringTransactionsController } from './finance-recurring-transactions.controller';
import { FinanceRecurringTransactionsService } from './finance-recurring-transactions.service';
import { FinanceRecurringConfirmService } from './finance-recurring-confirm.service';
import { FinanceLoansController } from './finance-loans.controller';
import { FinanceLoanInvitesController } from './finance-loan-invites.controller';
import { FinanceLoansService } from './finance-loans.service';
import { FinanceAdvancesController } from './finance-advances.controller';
import { FinanceAdvancesService } from './finance-advances.service';
import { CreditCardService } from './credit-card.service';
import { LoanDueReminderService } from './loan-due-reminder.service';
import { LoanInstallmentService } from './loan-installment.service';
import { SpendingAlertService } from './spending-alert.service';
import { SubscriptionService } from './subscription.service';
import { FinanceResetController } from './finance-reset.controller';
import { FinanceResetService } from './finance-reset.service';
import { FinanceReconcileController } from './finance-reconcile.controller';
import { FinanceReconcileService } from './finance-reconcile.service';

@Module({
  imports: [SpacesModule, LineNotifierModule, UsersModule, FriendsModule],
  controllers: [
    FinanceAccountsController,
    FinanceCategoriesController,
    FinanceTransactionsController,
    FinanceBudgetsController,
    FinanceRecurringTransactionsController,
    FinanceLoansController,
    FinanceLoanInvitesController,
    FinanceAdvancesController,
    FinanceResetController,
    FinanceReconcileController,
  ],
  providers: [
    FinanceAccessService,
    FinanceAccountsService,
    FinanceCategoriesService,
    FinanceTransactionsService,
    FinanceBudgetsService,
    FinanceRecurringTransactionsService,
    FinanceRecurringConfirmService,
    FinanceLoansService,
    FinanceAdvancesService,
    CreditCardService,
    LoanDueReminderService,
    LoanInstallmentService,
    SpendingAlertService,
    SubscriptionService,
    FinanceResetService,
    FinanceReconcileService,
  ],
  // Reused directly by LineModule so the LINE 財務總覽 command shares the
  // exact same balance/summary logic as the app's own finance screens,
  // instead of a second copy of the derived-balance math drifting out of
  // sync with it.
  exports: [
    FinanceReconcileService,
    FinanceAccessService,
    FinanceAccountsService,
    FinanceCategoriesService,
    FinanceTransactionsService,
    FinanceBudgetsService,
    FinanceLoansService,
    FinanceAdvancesService,
    // 理財評估：固定薪資＝每月定期收入。
    FinanceRecurringTransactionsService,
    // 定期交易確認：LINE 的「已扣款／還沒」按鈕。
    FinanceRecurringConfirmService,
    // 信用卡繳款：AI 查帳單、繳卡費。
    CreditCardService,
    // 訂閱費偵測：AI、LINE「訂閱」。
    SubscriptionService,
  ],
})
export class FinanceModule {}
