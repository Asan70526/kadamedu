import { Injectable } from '@nestjs/common';
import { LeadLostReasonCode, LeadStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { OquService } from '../oqu/oqu.service';

@Injectable()
export class AiSalesAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly oqu: OquService,
  ) {}

  async salesOverview(from?: Date, to?: Date) {
    const createdAt =
      from || to
        ? {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          }
        : undefined;

    const where = createdAt ? { createdAt } : {};

    const [
      total,
      won,
      lost,
      awaitingPayment,
      awaitingVoucher,
      consultation,
      lostRefusal,
      lostNoResponse,
      handoffs,
      aiMessages,
    ] = await Promise.all([
      this.prisma.lead.count({ where }),
      this.prisma.lead.count({ where: { ...where, status: LeadStatus.ENROLLED } }),
      this.prisma.lead.count({ where: { ...where, status: LeadStatus.REJECTED } }),
      this.prisma.lead.count({ where: { ...where, status: LeadStatus.AWAITING_PAYMENT } }),
      this.prisma.lead.count({ where: { ...where, status: LeadStatus.AWAITING_VOUCHER } }),
      this.prisma.lead.count({ where: { ...where, status: LeadStatus.CONSULTATION } }),
      this.prisma.lead.count({
        where: {
          ...where,
          status: LeadStatus.REJECTED,
          lostReasonCode: LeadLostReasonCode.EXPLICIT_REFUSAL,
        },
      }),
      this.prisma.lead.count({
        where: {
          ...where,
          status: LeadStatus.REJECTED,
          lostReasonCode: LeadLostReasonCode.NO_RESPONSE_72H,
        },
      }),
      this.prisma.lead.count({
        where: { ...where, handoffAt: { not: null } },
      }),
      this.prisma.message.count({
        where: {
          aiGenerated: true,
          ...(createdAt ? { createdAt } : {}),
        },
      }),
    ]);

    const closed = won + lost;
    const conversion = closed > 0 ? Math.round((won / closed) * 1000) / 10 : null;
    const oqu = await this.oqu.analytics();

    return {
      period: { from: from?.toISOString() ?? null, to: to?.toISOString() ?? null },
      updatedAt: new Date().toISOString(),
      oqu: {
        available: oqu.available,
        reason: oqu.reason,
        totals: oqu.totals,
        organizations: oqu.organizations,
      },
      kpis: {
        totalLeads: total,
        consultation,
        awaitingPayment,
        awaitingVoucher,
        won,
        lost,
        lostRefusal,
        lostNoResponse72h: lostNoResponse,
        handoffs,
        aiMessages,
        conversionPercent: conversion,
      },
    };
  }

  async directorAnswer(question: string) {
    const overview = await this.salesOverview();
    const q = question.toLowerCase();
    const k = overview.kpis;
    const oquStamp = overview.oqu.available ? 'OQU: импорт' : 'OQU: нет данных';
    const stamp = `Период: все время · CRM + ${oquStamp} · Обновлено: ${overview.updatedAt}`;

    if (/ученик|oqu|посещаем|доход|задолжен|групп/.test(q)) {
      if (!overview.oqu.available) {
        return {
          answer: `По данным OQU ответа нет: загрузите CSV или запросите API. ${stamp}`,
          data: overview,
        };
      }
      const t = overview.oqu.totals;
      const orgs = overview.oqu.organizations
        .map((o) => `${o.name}: ученики ${o.studentsTotal ?? 'н/д'}, доход ${o.revenue ?? 'н/д'}`)
        .join('; ');
      return {
        answer: `OQU итого: ученики ${t?.studentsTotal ?? 'н/д'}, активные ${t?.studentsActive ?? 'н/д'}, группы ${t?.groups ?? 'н/д'}, доход ${t?.revenue ?? 'н/д'}. По организациям: ${orgs}. ${stamp}`,
        data: overview,
      };
    }
    if (/конверс|выигран|won|зачисл/.test(q)) {
      return {
        answer: `Выиграно ${k.won}, проиграно ${k.lost}, конверсия ${k.conversionPercent ?? 'н/д'}%. ${stamp}`,
        data: overview,
      };
    }
    if (/72|не ответ|молч/.test(q)) {
      return {
        answer: `Проиграно из‑за отсутствия ответа 72ч: ${k.lostNoResponse72h}. Явных отказов: ${k.lostRefusal}. ${stamp}`,
        data: overview,
      };
    }
    if (/оплат|платн/.test(q)) {
      return {
        answer: `В колонке «Оплата» сейчас ${k.awaitingPayment} заявок. ${stamp}`,
        data: overview,
      };
    }
    if (/ваучер/.test(q)) {
      return {
        answer: `В колонке «Ваучер» сейчас ${k.awaitingVoucher} заявок. ${stamp}`,
        data: overview,
      };
    }
    return {
      answer: `Всего заявок: ${k.totalLeads}, консультации: ${k.consultation}, оплата: ${k.awaitingPayment}, ваучер: ${k.awaitingVoucher}, выиграно: ${k.won}, проиграно: ${k.lost}, handoff: ${k.handoffs}. ${stamp}`,
      data: overview,
    };
  }
}
