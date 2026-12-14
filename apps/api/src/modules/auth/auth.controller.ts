import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  AUTH_COOKIE,
  disableMfaSchema,
  enableMfaSchema,
  loginMfaSchema,
  loginSchema,
  updateCredentialsSchema,
} from 'shared';
import type {
  ApiSuccess,
  AuthSession,
  AuthUser,
  DisableMfaInput,
  EnableMfaInput,
  LoginInput,
  LoginMfaInput,
  LoginResponse,
  MfaEnabledDto,
  MfaSetupDto,
  UpdateCredentialsInput,
} from 'shared';
import { AllowDuringSetup, Public } from '../../common/decorators/auth.decorators.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AUTH_CONFIG } from './auth.config.js';
import type { AuthConfig } from './auth.config.js';
import { clearAuthCookies, setAuthCookies } from './auth.cookies.js';
import { AuthService, isMfaOutcome } from './auth.service.js';
import type { AuthResult } from './auth.service.js';

const toSession = ({ user, csrfToken }: AuthResult): AuthSession => ({ user, csrfToken });

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
  ) {}

  /** Bila akun ber-2FA, respons berisi `{ mfaRequired, mfaToken }` tanpa cookie sesi. */
  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiSuccess<LoginResponse>> {
    const result = await this.auth.login(body);
    if (isMfaOutcome(result)) return { success: true, data: result };
    setAuthCookies(res, result, this.config);
    return { success: true, data: toSession(result) };
  }

  @Public()
  @Post('login/mfa')
  @HttpCode(200)
  async loginMfa(
    @Body(new ZodValidationPipe(loginMfaSchema)) body: LoginMfaInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiSuccess<AuthSession>> {
    const result = await this.auth.loginMfa(body);
    setAuthCookies(res, result, this.config);
    return { success: true, data: toSession(result) };
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiSuccess<AuthSession>> {
    try {
      const result = await this.auth.refresh(req.cookies?.[AUTH_COOKIE.REFRESH]);
      setAuthCookies(res, result, this.config);
      return { success: true, data: toSession(result) };
    } catch (error) {
      clearAuthCookies(res, this.config);
      throw error;
    }
  }

  /** Publik agar logout tetap bisa membersihkan sesi walau access token sudah kedaluwarsa. */
  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<ApiSuccess<null>> {
    await this.auth.logout(req.cookies?.[AUTH_COOKIE.REFRESH]);
    clearAuthCookies(res, this.config);
    return { success: true, data: null };
  }

  @AllowDuringSetup()
  @Get('me')
  me(@CurrentUser() user: AuthUser): ApiSuccess<AuthUser> {
    return { success: true, data: user };
  }

  /** Ganti password / email / PIN milik sendiri. Sesi lain dicabut, cookie sesi ini diperbarui. */
  @AllowDuringSetup()
  @Post('credentials')
  @HttpCode(200)
  async updateCredentials(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(updateCredentialsSchema)) body: UpdateCredentialsInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiSuccess<AuthSession>> {
    const result = await this.auth.updateCredentials(user.id, body);
    setAuthCookies(res, result, this.config);
    return { success: true, data: toSession(result) };
  }

  @AllowDuringSetup()
  @Post('mfa/setup')
  @HttpCode(200)
  async setupMfa(@CurrentUser() user: AuthUser): Promise<ApiSuccess<MfaSetupDto>> {
    return { success: true, data: await this.auth.setupMfa(user.id) };
  }

  @AllowDuringSetup()
  @Post('mfa/enable')
  @HttpCode(200)
  async enableMfa(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(enableMfaSchema)) body: EnableMfaInput,
  ): Promise<ApiSuccess<MfaEnabledDto>> {
    return { success: true, data: await this.auth.enableMfa(user.id, body.code) };
  }

  @Post('mfa/disable')
  @HttpCode(200)
  async disableMfa(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(disableMfaSchema)) body: DisableMfaInput,
  ): Promise<ApiSuccess<null>> {
    await this.auth.disableMfa(user.id, body);
    return { success: true, data: null };
  }
}
