import { Module } from '@nestjs/common';
import { ContentService } from './content.service';
import { PublicContentController } from './public-content.controller';
import { AdminContentController } from './admin-content.controller';

@Module({
  controllers: [PublicContentController, AdminContentController],
  providers: [ContentService],
  exports: [ContentService],
})
export class ContentModule {}
