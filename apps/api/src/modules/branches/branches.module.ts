import { Module } from '@nestjs/common';
import { BranchesController, PublicBranchesController } from './branches.controller';
import { BranchesService } from './branches.service';

@Module({
  controllers: [PublicBranchesController, BranchesController],
  providers: [BranchesService],
  exports: [BranchesService],
})
export class BranchesModule {}
