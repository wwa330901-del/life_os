import { Injectable, Logger } from '@nestjs/common';
import type Anthropic from '@anthropic-ai/sdk';
import { AiUsageService } from '../knowledge/ai-usage.service';
import { agentModel, claudeJson, emptyUsage, usageFields } from '../ai/claude';
import { AiUnavailableError } from '../ai/ai-errors';
import { AiUsageStatus } from '../../generated/prisma/client.js';

export interface Receipt {
  merchant: string | null;
  total: number;
  date: string | null; // YYYY-MM-DD
  items: string | null;
  paymentMethod: string | null;
  /** 從使用者自己的支出分類裡挑的（照抄名稱）；挑不出來是 null。 */
  category: string | null;
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    isReceipt: { type: 'boolean' },
    merchant: { type: 'string' },
    total: { type: 'number' },
    date: { type: 'string' },
    items: { type: 'string' },
    paymentMethod: { type: 'string' },
    category: { type: 'string' },
  },
  required: ['isReceipt'],
};

export function receiptPrompt(categories: string[]): string {
  return [
    '判斷這張照片是不是「一筆消費的單據」：收據、統一發票、電子發票證明聯、刷卡簽單、POS 明細、外送或網購訂單畫面、繳費單收據都算；菜單、價目表、商品照片、風景、文章截圖都不算。',
    '是的話 isReceipt=true，並填：',
    '- merchant：店家名稱',
    '- total：實際付款總金額（數字，新台幣；有折扣用折扣後的）',
    '- date：消費日期 YYYY-MM-DD（民國年要換成西元，例如 115 年＝2026 年；看不到就不填）',
    '- items：買了什麼，最多三樣，用頓號隔開（例如「拿鐵、可頌」）',
    '- paymentMethod：看得出來才填（現金／信用卡／悠遊卡／Line Pay 等）',
    categories.length
      ? `- category：從這些支出分類挑最適合的一個，名稱照抄；都不適合就不填：${categories.join('、')}`
      : null,
    '不是的話 isReceipt=false，其他都不填。一律繁體中文。',
  ]
    .filter((line) => line !== null)
    .join('\n');
}

/** 拍收據記帳（2026-10-01 LINE；2026-12-20 App 也能拍）：先問 Claude 是不是單據，
 * 是的話讀出金額、店家、日期，並從使用者的支出分類挑一個。 */
@Injectable()
export class ReceiptReaderService {
  private readonly logger = new Logger(ReceiptReaderService.name);

  constructor(private readonly aiUsage: AiUsageService) {}

  /** null = 不是單據，或看不出金額，或判斷失敗。 */
  async read(userId: string, apiKey: string, image: Buffer, mimeType = 'image/jpeg', categories: string[] = []): Promise<Receipt | null> {
    const startedAt = Date.now();
    const model = agentModel();
    let usage = emptyUsage();
    try {
      const res = await claudeJson<unknown>({
        apiKey,
        model,
        effort: 'low',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mimeType as Anthropic.Base64ImageSource['media_type'], data: image.toString('base64') } },
          { type: 'text', text: receiptPrompt(categories) },
        ],
        schema: RESPONSE_SCHEMA,
        maxTokens: 4000,
      });
      usage = res.usage;
      await this.aiUsage.record({
        userId,
        feature: 'receipt',
        model,
        ...usageFields(usage),
        durationMs: Date.now() - startedAt,
        status: AiUsageStatus.SUCCESS,
      });
      return parseReceipt(res.text, categories);
    } catch (error) {
      await this.aiUsage.record({
        userId,
        feature: 'receipt',
        model,
        ...usageFields(usage),
        durationMs: Date.now() - startedAt,
        status: AiUsageStatus.FAILED,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      // 金鑰／付款／額度問題：讓呼叫端跟使用者說原因，不要默默當成不是收據。
      if (error instanceof AiUnavailableError) throw error;
      this.logger.warn(`收據判斷失敗（userId=${userId}）：${String(error)}`);
      return null;
    }
  }
}

/** categories 給了的話，category 一定要是其中一個（AI 亂編的名稱不算）。 */
export function parseReceipt(outputText: string | undefined, categories: string[] = []): Receipt | null {
  if (!outputText) return null;
  const raw = JSON.parse(outputText) as Record<string, unknown>;
  const total = Number(raw.total);
  if (raw.isReceipt !== true || !Number.isFinite(total) || total <= 0) return null;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const date = str(raw.date);
  const category = str(raw.category);
  return {
    merchant: str(raw.merchant),
    total: Math.round(total),
    date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    items: str(raw.items),
    paymentMethod: str(raw.paymentMethod),
    category: category && categories.includes(category) ? category : null,
  };
}

/** 記帳的備註：「全家：拿鐵、可頌」。 */
export function receiptNote(r: Pick<Receipt, 'merchant' | 'items'>): string | null {
  if (r.merchant && r.items) return `${r.merchant}：${r.items}`;
  return r.merchant ?? r.items ?? null;
}
