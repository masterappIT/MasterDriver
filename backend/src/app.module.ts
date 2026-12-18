import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { CarpoolsModule } from './carpools/carpools.module';
import { DealsModule } from './deals/deals.module';
import { FlightsModule } from './flights/flights.module';
import { GroupsModule } from './groups/groups.module';
import { PaymentMethodsModule } from './payment-methods/payment-methods.module';
import { HealthController } from './health.controller';
import { NotificationsModule } from './notifications/notifications.module';
import { ObservabilityModule } from './observability/observability.module';
import { OrdersModule } from './orders/orders.module';
import { PrismaModule } from './prisma.module';
import { PreferencesController, ProfileController } from './profile/profile.controller';
import { LinkPreviewModule } from './link-preview/link-preview.module';
import { MasterBoxModule } from './masterbox/masterbox.module';
import { ProfilePagesModule } from './profile-pages/profile-pages.module';
import { PushSchedulerService } from './push/push-scheduler.service';
import { PushModule } from './push/push.module';
import { SiteModule } from './site/site.module';
import { StorageModule } from './storage/storage.module';
import { SupportModule } from './support/support.module';

@Module({
  imports: [PrismaModule, StorageModule, ObservabilityModule, PushModule, NotificationsModule, MasterBoxModule, AuthModule, OrdersModule, BillingModule, AdminModule, SiteModule, GroupsModule, PaymentMethodsModule, SupportModule, ProfilePagesModule, LinkPreviewModule, CarpoolsModule, DealsModule, FlightsModule],
  controllers: [HealthController, ProfileController, PreferencesController],
  providers: [PushSchedulerService],
})
export class AppModule {}
