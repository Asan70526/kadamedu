import { Controller, Get, Param } from '@nestjs/common';
import { Public } from '../../common/decorators';
import { ContentService } from './content.service';

@Controller('public')
export class PublicContentController {
  constructor(private readonly content: ContentService) {}

  @Public()
  @Get('site')
  site() {
    return this.content.site();
  }

  @Public()
  @Get('courses/:slug')
  course(@Param('slug') slug: string) {
    return this.content.publicCourse(slug);
  }
}
