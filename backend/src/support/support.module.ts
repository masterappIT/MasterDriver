import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { MasterBoxController } from './masterbox.controller';
import { SupportService } from './support.service';

/**
 * Legacy built-in support HTTP controllers (SupportController, AdminSupportController) are
 * intentionally unmounted since customer support moved entirely to MasterBox (docs/DECISIONS.md,
 * 2026-11-20 & 2026-12-12). SupportService stays exported for the daily media-expiry purge CLI.
 */
@Module({
  imports: [AdminModule],
  controllers: [MasterBoxController],
  providers: [SupportService],
  exports: [SupportService],
})
export class SupportModule {}
