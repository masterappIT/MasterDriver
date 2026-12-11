import { Global, Module } from '@nestjs/common';
import { PushTokensController } from './push.controller';
import { LivePushSender, PUSH_SENDER } from './push-sender';
import { PushService } from './push.service';

/**
 * Global and dependency-free of NotificationsModule, so NotificationsService and OrdersService
 * can inject PushService directly without circular module references.
 */
@Global()
@Module({
  controllers: [PushTokensController],
  providers: [
    PushService,
    { provide: PUSH_SENDER, useClass: LivePushSender },
  ],
  exports: [PushService, PUSH_SENDER],
})
export class PushModule {}
