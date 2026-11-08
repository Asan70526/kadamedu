import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import type { z } from 'zod';
import {
  courseSchema,
  faqSchema,
  programSchema,
  siteSettingsSchema,
  teacherSchema,
  testimonialSchema,
} from '@kadamedu/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getRequestMeta } from '../../common/utils/request';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import { ContentService } from './content.service';

@Controller('content')
export class AdminContentController {
  constructor(private readonly content: ContentService) {}

  // Courses ---------------------------------------------------------------

  @Get('courses')
  @RequirePermissions('content:read')
  courses() {
    return this.content.coursesAdmin();
  }

  @Post('courses')
  @RequirePermissions('content:write')
  createCourse(
    @Body(new ZodValidationPipe(courseSchema)) body: z.infer<typeof courseSchema>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.content.createCourse(body, actor, getRequestMeta(request));
  }

  @Patch('courses/:id')
  @RequirePermissions('content:write')
  updateCourse(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(courseSchema.partial())) body: Partial<z.infer<typeof courseSchema>>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.content.updateCourse(id, body, actor, getRequestMeta(request));
  }

  @Delete('courses/:id')
  @RequirePermissions('content:write')
  deleteCourse(@Param('id') id: string, @CurrentUser() actor: AuthUser, @Req() request: Request) {
    return this.content.deleteCourse(id, actor, getRequestMeta(request));
  }

  // Programs --------------------------------------------------------------

  @Get('programs')
  @RequirePermissions('content:read')
  programs() {
    return this.content.programsAdmin();
  }

  @Post('programs')
  @RequirePermissions('content:write')
  createProgram(
    @Body(new ZodValidationPipe(programSchema)) body: z.infer<typeof programSchema>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.content.createProgram(body, actor, getRequestMeta(request));
  }

  @Patch('programs/:id')
  @RequirePermissions('content:write')
  updateProgram(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(programSchema.partial())) body: Partial<z.infer<typeof programSchema>>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.content.updateProgram(id, body, actor, getRequestMeta(request));
  }

  @Delete('programs/:id')
  @RequirePermissions('content:write')
  deleteProgram(@Param('id') id: string, @CurrentUser() actor: AuthUser, @Req() request: Request) {
    return this.content.deleteProgram(id, actor, getRequestMeta(request));
  }

  // Teachers --------------------------------------------------------------

  @Get('teachers')
  @RequirePermissions('content:read')
  teachers() {
    return this.content.teachersAdmin();
  }

  @Post('teachers')
  @RequirePermissions('content:write')
  createTeacher(
    @Body(new ZodValidationPipe(teacherSchema)) body: z.infer<typeof teacherSchema>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.content.createTeacher(body, actor, getRequestMeta(request));
  }

  @Patch('teachers/:id')
  @RequirePermissions('content:write')
  updateTeacher(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(teacherSchema.partial())) body: Partial<z.infer<typeof teacherSchema>>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.content.updateTeacher(id, body, actor, getRequestMeta(request));
  }

  @Delete('teachers/:id')
  @RequirePermissions('content:write')
  deleteTeacher(@Param('id') id: string, @CurrentUser() actor: AuthUser, @Req() request: Request) {
    return this.content.deleteTeacher(id, actor, getRequestMeta(request));
  }

  // Testimonials ----------------------------------------------------------

  @Get('testimonials')
  @RequirePermissions('content:read')
  testimonials() {
    return this.content.testimonialsAdmin();
  }

  @Post('testimonials')
  @RequirePermissions('content:write')
  createTestimonial(
    @Body(new ZodValidationPipe(testimonialSchema)) body: z.infer<typeof testimonialSchema>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.content.createTestimonial(body, actor, getRequestMeta(request));
  }

  @Patch('testimonials/:id')
  @RequirePermissions('content:write')
  updateTestimonial(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(testimonialSchema.partial()))
    body: Partial<z.infer<typeof testimonialSchema>>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.content.updateTestimonial(id, body, actor, getRequestMeta(request));
  }

  @Delete('testimonials/:id')
  @RequirePermissions('content:write')
  deleteTestimonial(@Param('id') id: string, @CurrentUser() actor: AuthUser, @Req() request: Request) {
    return this.content.deleteTestimonial(id, actor, getRequestMeta(request));
  }

  // FAQ -------------------------------------------------------------------

  @Get('faq')
  @RequirePermissions('content:read')
  faq() {
    return this.content.faqAdmin();
  }

  @Post('faq')
  @RequirePermissions('content:write')
  createFaq(
    @Body(new ZodValidationPipe(faqSchema)) body: z.infer<typeof faqSchema>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.content.createFaq(body, actor, getRequestMeta(request));
  }

  @Patch('faq/:id')
  @RequirePermissions('content:write')
  updateFaq(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(faqSchema.partial())) body: Partial<z.infer<typeof faqSchema>>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.content.updateFaq(id, body, actor, getRequestMeta(request));
  }

  @Delete('faq/:id')
  @RequirePermissions('content:write')
  deleteFaq(@Param('id') id: string, @CurrentUser() actor: AuthUser, @Req() request: Request) {
    return this.content.deleteFaq(id, actor, getRequestMeta(request));
  }

  // Site settings ---------------------------------------------------------

  @Get('site-settings')
  @RequirePermissions('settings:read')
  siteSettings() {
    return this.content.siteSettings();
  }

  @Patch('site-settings')
  @RequirePermissions('settings:write')
  updateSiteSettings(
    @Body(new ZodValidationPipe(siteSettingsSchema)) body: z.infer<typeof siteSettingsSchema>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.content.updateSiteSettings(body, actor, getRequestMeta(request));
  }
}
