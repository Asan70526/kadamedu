import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getRequestMeta } from '../../common/utils/request';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import type { Request } from 'express';
import {
  AppointmentsService,
  appointmentCreateSchema,
  appointmentQuerySchema,
  appointmentStatusSchema,
  appointmentUpdateSchema,
} from './appointments.service';

@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Get()
  @RequirePermissions('schedule:read')
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(appointmentQuerySchema))
    query: z.infer<typeof appointmentQuerySchema>,
  ) {
    return this.appointments.list(user, query);
  }

  @Get(':id')
  @RequirePermissions('schedule:read')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.appointments.get(user, id);
  }

  @Post()
  @RequirePermissions('schedule:write')
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(appointmentCreateSchema))
    body: z.infer<typeof appointmentCreateSchema>,
    @Req() request: Request,
  ) {
    return this.appointments.create(user, body, getRequestMeta(request));
  }

  @Patch(':id')
  @RequirePermissions('schedule:write')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(appointmentUpdateSchema))
    body: z.infer<typeof appointmentUpdateSchema>,
    @Req() request: Request,
  ) {
    return this.appointments.update(user, id, body, getRequestMeta(request));
  }

  @Patch(':id/status')
  @RequirePermissions('schedule:write')
  setStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(appointmentStatusSchema))
    body: z.infer<typeof appointmentStatusSchema>,
    @Req() request: Request,
  ) {
    return this.appointments.setStatus(user, id, body, getRequestMeta(request));
  }

  @Delete(':id')
  @RequirePermissions('schedule:write')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() request: Request) {
    return this.appointments.remove(user, id, getRequestMeta(request));
  }
}
