import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AiService } from './ai.service';

@Injectable()
export class AiOutboxScheduler {
  private readonly logger = new Logger(AiOutboxScheduler.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
  ) {}

  @Cron('*/1 * * * *')
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const due = await this.prisma.aiOutbox.findMany({
        where: {
          status: 'PENDING',
          nextAttemptAt: { lte: new Date() },
        },
        orderBy: { nextAttemptAt: 'asc' },
        take: 20,
      });
      for (const job of due) {
        try {
          await this.ai.processOutboxJob(job.id);
        } catch (error) {
          this.logger.warn(
            `Outbox job ${job.id} failed: ${error instanceof Error ? error.message : 'unknown'}`,
          );
        }
      }
    } finally {
      this.running = false;
    }
  }
}
