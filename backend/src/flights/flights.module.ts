import { Module } from '@nestjs/common';
import { FlightsController } from './flights.controller';
import { FlightsService } from './flights.service';
import { HkiaFlightProvider } from './hkia-flight.provider';
import { MacauFlightProvider } from './macau-flight.provider';

@Module({
  controllers: [FlightsController],
  providers: [HkiaFlightProvider, MacauFlightProvider, FlightsService],
})
export class FlightsModule {}
