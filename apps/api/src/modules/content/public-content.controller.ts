import { Controller, Get, Header, Param } from '@nestjs/common';
import { Public } from '../../common/decorators';
import { ContentService } from './content.service';

@Controller('public')
export class PublicContentController {
  constructor(private readonly content: ContentService) {}

  @Public()
  @Get('site')
  @Header('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=300')
  site() {
    return this.content.site();
  }

  @Public()
  @Get('courses/:slug')
  @Header('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=300')
  course(@Param('slug') slug: string) {
    return this.content.publicCourse(slug);
  }
}
