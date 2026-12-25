import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard, CurrentUser } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { ZodPipe } from '../common/zod-pipe';
import { FlightsService, MAX_FLIGHT_LIMIT } from './flights.service';

const flightQuerySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  direction: z.enum(['all', 'arrival', 'departure']).default('all'),
  q: z.string().trim().max(32).optional(),
  lang: z.enum(['zh_HK', 'zh_CN', 'en']).default('zh_HK'),
  limit: z.coerce.number().int().min(1).max(MAX_FLIGHT_LIMIT).optional(),
});

type FlightQuery = z.infer<typeof flightQuerySchema>;

@Controller('flights')
@UseGuards(AuthGuard)
export class FlightsController {
  constructor(@Inject(FlightsService) private readonly flights: FlightsService) {}

  @Get()
  all(@CurrentUser() user: SessionUser, @Query(new ZodPipe(flightQuerySchema)) query: FlightQuery) {
    return this.flights.queryAll(user.id, query);
  }

  @Get('hkg')
  hkg(@CurrentUser() user: SessionUser, @Query(new ZodPipe(flightQuerySchema)) query: FlightQuery) {
    return this.flights.queryHkg(user.id, query);
  }

  @Get('mfm')
  mfm(@CurrentUser() user: SessionUser, @Query(new ZodPipe(flightQuerySchema)) query: FlightQuery) {
    return this.flights.queryMfm(user.id, query);
  }
}
