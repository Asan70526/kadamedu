import { Module } from '@nestjs/common';
import { OquController } from './oqu.controller';
import { OquService } from './oqu.service';

@Module({
  controllers: [OquController],
  providers: [OquService],
  exports: [OquService],
})
export class OquModule {}
