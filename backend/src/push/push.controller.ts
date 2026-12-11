import { Body, Controller, Delete, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import {
  pushTokenRegisterSchema,
  pushTokenRemoveSchema,
  type PushTokenRegister,
  type PushTokenRemove,
} from '@masterdriver/shared';
import { AuthGuard, CurrentUser } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { ZodPipe } from '../common/zod-pipe';
import { PushService } from './push.service';

@Controller('me/push-tokens')
@UseGuards(AuthGuard)
export class PushTokensController {
  constructor(@Inject(PushService) private readonly push: PushService) {}

  @Post()
  @HttpCode(200)
  register(@CurrentUser() user: SessionUser, @Body(new ZodPipe(pushTokenRegisterSchema)) body: PushTokenRegister) {
    return this.push.registerToken(user, body);
  }

  @Delete()
  @HttpCode(200)
  remove(
    @CurrentUser() user: SessionUser,
    @Body(new ZodPipe(pushTokenRemoveSchema.optional())) body?: PushTokenRemove,
  ) {
    return this.push.removeToken(user, body);
  }
}
