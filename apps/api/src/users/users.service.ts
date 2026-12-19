import { decryptSecret, encryptSecret } from '../common/secret-box';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  findByEmail(email: string) {
    return this.prisma.user.findUnique({ where: { email } });
  }

  findByUsername(username: string) {
    return this.prisma.user.findUnique({ where: { username } });
  }

  /** `geminiApiKey` / `claudeApiKey` come back decrypted (stored encrypted, see common/secret-box). */
  async findById(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    return user && { ...user, geminiApiKey: decryptSecret(user.geminiApiKey), claudeApiKey: decryptSecret(user.claudeApiKey) };
  }

  async setClaudeApiKey(userId: string, apiKey: string | null): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { claudeApiKey: encryptSecret(apiKey || null) },
    });
  }

  async hasClaudeApiKey(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { claudeApiKey: true } });
    return Boolean(decryptSecret(user?.claudeApiKey));
  }

  /** null/undefined and '' are both treated as "cleared" — the App's clear
   * button sends an empty string rather than omitting the field. */
  async setGeminiApiKey(userId: string, apiKey: string | null): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { geminiApiKey: encryptSecret(apiKey || null) },
    });
  }

  async hasGeminiApiKey(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { geminiApiKey: true },
    });
    return Boolean(decryptSecret(user?.geminiApiKey));
  }

  /** Used to resolve a KnowledgeCategory.blacklistedUserIds array back into
   * display-able {id, name, email} entries — plain scalar array, no
   * relation to join through. */
  findManyByIds(ids: string[]) {
    return this.prisma.user.findMany({ where: { id: { in: ids } } });
  }

  findByGoogleId(googleId: string) {
    return this.prisma.user.findUnique({ where: { googleId } });
  }

  createWithPassword(data: {
    username: string;
    email: string;
    passwordHash: string;
    name: string;
    verificationCode: string;
    verificationCodeExpiresAt: Date;
  }) {
    return this.prisma.user.create({ data });
  }

  createFromGoogle(data: {
    username: string;
    email: string;
    name: string;
    googleId: string;
  }) {
    return this.prisma.user.create({
      data: { ...data, emailVerifiedAt: new Date() },
    });
  }

  linkGoogleId(userId: string, googleId: string) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { googleId },
    });
  }

  /** Self-service: any logged-in user can change their own display name
   * (distinct from the platform-admin user list, which is read-only). */
  /** 改顯示名稱或外觀風格；沒給的欄位不動。 */
  updateProfile(userId: string, data: { name?: string; appTheme?: string; appLayout?: string }) {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.name ? { name: data.name } : {}),
        ...(data.appTheme ? { appTheme: data.appTheme } : {}),
        ...(data.appLayout ? { appLayout: data.appLayout } : {}),
      },
    });
  }

  markOnboarded(userId: string) {
    return this.prisma.user.update({ where: { id: userId }, data: { onboardedAt: new Date() } });
  }

  /** 還沒驗證的帳號重新註冊：用這次填的資料蓋掉（之前那次可能是驗證信沒收到）。 */
  resetUnverified(
    userId: string,
    data: { username: string; passwordHash: string; name: string; verificationCode: string; verificationCodeExpiresAt: Date },
  ) {
    return this.prisma.user.update({ where: { id: userId }, data });
  }

  setVerificationCode(userId: string, code: string, expiresAt: Date) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { verificationCode: code, verificationCodeExpiresAt: expiresAt },
    });
  }

  markEmailVerified(userId: string) {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        emailVerifiedAt: new Date(),
        verificationCode: null,
        verificationCodeExpiresAt: null,
      },
    });
  }

  /// Google sign-in doesn't provide a username, so derive one from the
  /// email's local part and disambiguate against existing accounts.
  async generateUniqueUsernameFromEmail(email: string): Promise<string> {
    const base =
      email
        .split('@')[0]
        .replace(/[^a-zA-Z0-9_]/g, '')
        .slice(0, 15) || 'user';

    let candidate = base;
    let suffix = 0;
    while (await this.findByUsername(candidate)) {
      suffix += 1;
      candidate = `${base}${suffix}`;
    }
    return candidate;
  }
}
