import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { otpRequestSchema, otpVerifySchema, type OtpRequest, type OtpVerify } from '@masterdriver/shared';
import { APP_CONFIG, type AppConfig } from '../config';
import { extractClientMeta } from '../common/device-info';
import { resolveIpRegion } from '../observability/region';
import { ZodPipe } from '../common/zod-pipe';
import { PrismaService } from '../prisma.service';
import { AccountDeletionService } from './account-deletion.service';
import { AuthGuard, CurrentUser, SESSION_COOKIE } from './auth.guard';
import { AuthService, SESSION_TTL_MS, type SessionUser } from './auth.service';

@Controller()
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AccountDeletionService) private readonly accountDeletion: AccountDeletionService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Post('auth/otp/request')
  @HttpCode(200)
  requestCode(@Body(new ZodPipe(otpRequestSchema)) body: OtpRequest, @Req() request: Request) {
    return this.auth.requestCode(body, request.ip);
  }

  @Get('auth/otp/areas')
  signInAreas() {
    return this.auth.signInAreas();
  }

  @Post('auth/otp/verify')
  @HttpCode(200)
  async verifyCode(
    @Body(new ZodPipe(otpVerifySchema)) body: OtpVerify,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const ipRegion = await resolveIpRegion(request.ip);
    const result = await this.auth.verifyCode(body, extractClientMeta(request.headers, ipRegion));
    response.cookie(SESSION_COOKIE, result.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.sessionCookieSecure,
      maxAge: SESSION_TTL_MS,
      path: '/',
    });
    return result;
  }

  @Post('auth/logout')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  async logout(@CurrentUser() user: SessionUser, @Res({ passthrough: true }) response: Response) {
    await this.auth.revokeSession(user.sessionId);
    response.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@CurrentUser() user: SessionUser) {
    const profile = await this.prisma.driverProfile.findUnique({ where: { userId: user.id } });
    return {
      user: { id: user.id, code: user.code, countryCode: user.countryCode, phone: user.phone, locale: user.locale },
      profile,
    };
  }

  /** Self-service account deletion preview (blocking active orders/carpools and counts). */
  @Get('me/deletion')
  @UseGuards(AuthGuard)
  deletionPreview(@CurrentUser() user: SessionUser) {
    return this.accountDeletion.preview(user.id);
  }

  /** Self-service permanent account deletion (Apple Guideline 5.1.1(v) & Google Play). */
  @Delete('me')
  @UseGuards(AuthGuard)
  async deleteMe(@CurrentUser() user: SessionUser, @Res({ passthrough: true }) response: Response) {
    const result = await this.accountDeletion.deleteAccount(user.id);
    response.clearCookie(SESSION_COOKIE, { path: '/' });
    return result;
  }
}
