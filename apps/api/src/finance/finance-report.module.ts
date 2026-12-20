import { Module } from '@nestjs/common';
import { FinanceModule } from './finance.module';
import { StocksModule } from '../stocks/stocks.module';
import { FinanceReportService } from './finance-report.service';
import { FinanceReportController } from './finance-report.controller';
import { FinanceHealthService } from './finance-health.service';
import { FinancePlanService } from './finance-plan.service';
import { WishlistService } from './wishlist.service';
import { WishlistAiService } from './wishlist-ai.service';
import { WishlistController } from './wishlist.controller';
import { RetirementService } from './retirement.service';
import { RetirementController } from './retirement.controller';
import { RetirementAiService } from './retirement-ai.service';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { UsersModule } from '../users/users.module';
import { ReceiptReaderService } from './receipt-reader.service';
import { FinanceReceiptService } from './finance-receipt.service';
import { FinanceReceiptController } from './finance-receipt.controller';

/// Split out from FinanceModule (rather than added to it) specifically to
/// avoid a circular import — StocksModule already imports FinanceModule
/// (needs FinanceAccountsService for stock trade settlement), and this
/// report needs StocksHoldingsService, so it has to sit above both instead
/// of living inside either one.
@Module({
  // KnowledgeModule for AiUsageService（理財評估用 AI）。
  // UsersModule 拿 Claude 金鑰（拍收據記帳）。
  imports: [FinanceModule, StocksModule, KnowledgeModule, UsersModule],
  controllers: [FinanceReceiptController, FinanceReportController, WishlistController, RetirementController],
  providers: [ReceiptReaderService, FinanceReceiptService, FinanceReportService, FinanceHealthService, FinancePlanService, WishlistService, WishlistAiService, RetirementService, RetirementAiService],
  // 人生目標的「淨資產」追蹤用同一套算法，不另寫一份。購物車給萬用 AI、LINE 用。
  exports: [FinanceReceiptService, FinanceReportService, FinanceHealthService, FinancePlanService, WishlistService, WishlistAiService, RetirementService, RetirementAiService],
})
export class FinanceReportModule {}
