import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { UsersService } from '../users/users.service';
import { SpacesService } from '../spaces/spaces.service';
import { EmailService } from '../email/email.service';
import { GoogleAuthService } from './google-auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { ResendVerificationDto } from './dto/resend-verification.dto';
import { GoogleLoginDto } from './dto/google-login.dto';

const SALT_ROUNDS = 10;
const VERIFICATION_CODE_TTL_MS = 15 * 60 * 1000;

interface AuthUser {
  id: string;
  username: string;
  email: string;
  name: string;
  isPlatformAdmin: boolean;
  appTheme?: string | null;
  appLayout?: string | null;
  onboardedAt?: Date | null;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly spacesService: SpacesService,
    private readonly jwtService: JwtService,
    private readonly emailService: EmailService,
    private readonly googleAuthService: GoogleAuthService,
  ) {}

  /** 2026-12-20 實測報告第 2 項：以前先建帳號再寄信，信寄不出去就留下一個進不去的帳號
   * （再註冊說已註冊、登入說沒驗證）。現在先寄信、寄成功才建帳號；
   * 還沒驗證過的 Email 可以重新註冊（蓋掉上次填的資料、重寄驗證碼）。 */
  async register(dto: RegisterDto) {
    const existingEmail = await this.usersService.findByEmail(dto.email);
    if (existingEmail?.emailVerifiedAt || (existingEmail && !existingEmail.passwordHash)) {
      throw new ConflictException('Email already registered');
    }
    const existingUsername = await this.usersService.findByUsername(
      dto.username,
    );
    if (existingUsername && existingUsername.id !== existingEmail?.id) {
      throw new ConflictException('Username already taken');
    }

    const passwordHash = await bcrypt.hash(dto.password, SALT_ROUNDS);
    const code = this.generateVerificationCode();
    await this.sendCodeOrExplain(dto.email, code);

    const data = {
      username: dto.username,
      passwordHash,
      name: dto.name,
      verificationCode: code,
      verificationCodeExpiresAt: new Date(
        Date.now() + VERIFICATION_CODE_TTL_MS,
      ),
    };
    if (existingEmail) {
      await this.usersService.resetUnverified(existingEmail.id, data);
      return { email: existingEmail.email, message: '請查看信箱輸入驗證碼' };
    }
    const user = await this.usersService.createWithPassword({ ...data, email: dto.email });
    await this.spacesService.createPersonalSpace(user.id, user.name);
    return { email: user.email, message: '請查看信箱輸入驗證碼' };
  }

  /** 寄不出去時給使用者看得懂、知道怎麼辦的話；EmailService 已經 logger.error 通知管理員。 */
  private async sendCodeOrExplain(email: string, code: string, resend = false) {
    try {
      await this.emailService.sendVerificationCode(email, code);
    } catch {
      throw new BadRequestException(
        resend
          ? '驗證信寄不出去，已通知管理員處理。可以晚點再按一次「重寄驗證碼」，或直接用 Google 登入。'
          : '驗證信寄不出去，已通知管理員處理。帳號還沒建立，可以晚點再註冊一次，或直接用 Google 登入。',
      );
    }
  }

  async verifyEmail(dto: VerifyEmailDto) {
    const user = await this.usersService.findByEmail(dto.email);
    if (
      !user ||
      user.verificationCode !== dto.code ||
      !user.verificationCodeExpiresAt ||
      user.verificationCodeExpiresAt < new Date()
    ) {
      throw new BadRequestException('驗證碼錯誤或已過期');
    }

    const verified = await this.usersService.markEmailVerified(user.id);
    return this.buildAuthResponse(verified);
  }

  async resendVerification(dto: ResendVerificationDto) {
    const user = await this.usersService.findByEmail(dto.email);
    if (!user) {
      throw new NotFoundException('找不到這個帳號');
    }
    if (user.emailVerifiedAt) {
      throw new BadRequestException('這個帳號已經驗證過了');
    }

    const code = this.generateVerificationCode();
    await this.usersService.setVerificationCode(
      user.id,
      code,
      new Date(Date.now() + VERIFICATION_CODE_TTL_MS),
    );
    await this.sendCodeOrExplain(user.email, code, true);
    return { message: '驗證碼已重新寄出' };
  }

  async login(dto: LoginDto) {
    const user = await this.usersService.findByUsername(dto.username);
    if (!user) {
      throw new UnauthorizedException('Invalid username or password');
    }
    if (!user.passwordHash) {
      throw new UnauthorizedException(
        '此帳號使用 Google 登入，請用 Google 登入',
      );
    }

    const passwordMatches = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );
    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid username or password');
    }
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException('請先完成信箱驗證');
    }

    return this.buildAuthResponse(user);
  }

  async googleLogin(dto: GoogleLoginDto) {
    const profile = await this.googleAuthService.exchangeCodeForProfile(
      dto.code,
      dto.redirectUri,
    );

    let user = await this.usersService.findByGoogleId(profile.googleId);
    if (!user) {
      const existingByEmail = await this.usersService.findByEmail(
        profile.email,
      );
      if (existingByEmail) {
        user = await this.usersService.linkGoogleId(
          existingByEmail.id,
          profile.googleId,
        );
        if (!existingByEmail.emailVerifiedAt) {
          user = await this.usersService.markEmailVerified(user.id);
        }
      } else {
        const username =
          await this.usersService.generateUniqueUsernameFromEmail(
            profile.email,
          );
        user = await this.usersService.createFromGoogle({
          username,
          email: profile.email,
          name: profile.name,
          googleId: profile.googleId,
        });
        await this.spacesService.createPersonalSpace(user.id, user.name);
      }
    }

    return this.buildAuthResponse(user);
  }

  private generateVerificationCode(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  private buildAuthResponse(user: AuthUser) {
    const accessToken = this.jwtService.sign({
      sub: user.id,
      email: user.email,
    });
    return {
      accessToken,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.name,
        isPlatformAdmin: user.isPlatformAdmin,
        appTheme: user.appTheme ?? null,
        appLayout: user.appLayout ?? null,
        onboarded: user.onboardedAt != null,
      },
    };
  }
}
