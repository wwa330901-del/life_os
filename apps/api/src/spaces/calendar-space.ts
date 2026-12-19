import type { PrismaService } from '../prisma/prisma.service';
import { SpaceType } from '../../generated/prisma/client.js';

/** 使用者的行事曆：沒有就建一個。App、LINE、AI 都用這個（2026-12-20 實測報告第 4 項：
 * 以前 LINE／AI 排行程遇到沒開過 App 行事曆的人，會叫他「先到 App 建立行事曆空間」）。 */
export async function getOrCreateCalendarSpace(prisma: PrismaService, userId: string) {
  const existing = await prisma.space.findUnique({ where: { calendarOwnerUserId: userId } });
  if (existing) return existing;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  try {
    return await prisma.space.create({
      data: { type: SpaceType.CALENDAR, name: `${user.name} 的行事曆`, calendarOwnerUserId: userId },
    });
  } catch (error) {
    // 同時兩個請求都在建 → 另一個先建好了，拿它的。
    const raced = await prisma.space.findUnique({ where: { calendarOwnerUserId: userId } });
    if (raced) return raced;
    throw error;
  }
}
