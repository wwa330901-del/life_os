import { BadRequestException, Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import { IsIn, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/jwt-payload';
import { aiUnavailableMessage, AiUnavailableError } from '../ai/ai-errors';
import { FinanceAccessService } from './finance-access.service';
import { FinanceReceiptService, NOT_A_RECEIPT } from './finance-receipt.service';

class ReadReceiptDto {
  /** 照片的 base64（App 先縮到 1600px 以內，通常幾百 KB）。 */
  @IsString()
  @MaxLength(10_000_000)
  imageBase64: string;

  @IsIn(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
  mimeType: string;
}

/** App 拍收據記帳（2026-12-20）：讀出金額、日期、分類，App 填進記帳表單，使用者選帳戶後存。 */
@UseGuards(JwtAuthGuard)
@Controller('spaces/:spaceId/finance/receipts')
export class FinanceReceiptController {
  constructor(
    private readonly receipts: FinanceReceiptService,
    private readonly access: FinanceAccessService,
  ) {}

  @Post('read')
  async read(@CurrentUser() user: AuthenticatedUser, @Param('spaceId') spaceId: string, @Body() dto: ReadReceiptDto) {
    await this.access.assertPersonalSpace(user.id, spaceId);
    const image = Buffer.from(dto.imageBase64, 'base64');
    if (image.length === 0) throw new BadRequestException('照片是空的，請再選一次');
    try {
      const result = await this.receipts.analyze(user.id, spaceId, image, dto.mimeType);
      if (!result) throw new BadRequestException(NOT_A_RECEIPT);
      return result;
    } catch (error) {
      if (error instanceof AiUnavailableError) throw new BadRequestException(aiUnavailableMessage(error));
      throw error;
    }
  }
}
