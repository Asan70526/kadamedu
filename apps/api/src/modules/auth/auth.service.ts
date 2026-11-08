import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import type { Role } from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { RequestMeta } from '../../common/auth/auth-user.interface';

const REFRESH_TOKEN_BYTES = 48;

interface TokenUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  branchId: string | null;
  avatarUrl: string | null;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  private accessTtlSeconds(): number {
    const raw = this.config.get<string>('JWT_ACCESS_TTL', '15m');
    const match = raw.match(/^(\d+)([smhd])?$/);
    if (!match) return 900;
    const amount = Number(match[1]);
    const unit = match[2] ?? 's';
    const multiplier = unit === 'm' ? 60 : unit === 'h' ? 3600 : unit === 'd' ? 86400 : 1;
    return amount * multiplier;
  }

  private refreshTtlDays(): number {
    return Number(this.config.get<string>('JWT_REFRESH_TTL_DAYS', '30')) || 30;
  }

  async login(email: string, password: string, meta: RequestMeta) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) {
      await this.audit.log({
        type: 'AUTH_LOGIN_FAILED',
        entity: 'User',
        entityId: user?.id ?? email,
        message: 'Неудачная попытка входа',
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      throw new UnauthorizedException('Неверный email или пароль');
    }

    const passwordValid = await verify(user.passwordHash, password);
    if (!passwordValid) {
      await this.audit.log({
        type: 'AUTH_LOGIN_FAILED',
        entity: 'User',
        entityId: user.id,
        message: 'Неверный пароль',
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      throw new UnauthorizedException('Неверный email или пароль');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const tokens = await this.issueTokens(
      { id: user.id, email: user.email, name: user.name, role: user.role, branchId: user.branchId, avatarUrl: user.avatarUrl },
      meta,
    );

    await this.audit.log({
      type: 'AUTH_LOGIN',
      entity: 'User',
      entityId: user.id,
      actorId: user.id,
      message: 'Вход в CRM',
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return {
      ...tokens,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        branchId: user.branchId,
        avatarUrl: user.avatarUrl,
      },
    };
  }

  async issueTokens(user: TokenUser, meta: RequestMeta) {
    const accessToken = await this.jwt.signAsync(
      { sub: user.id, role: user.role },
      { expiresIn: this.accessTtlSeconds() },
    );

    const refreshToken = randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
    const expiresAt = new Date(Date.now() + this.refreshTtlDays() * 86_400_000);

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: sha256(refreshToken),
        expiresAt,
        userAgent: meta.userAgent?.slice(0, 500),
        ip: meta.ip,
      },
    });

    return {
      accessToken,
      refreshToken,
      accessTokenExpiresIn: this.accessTtlSeconds(),
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        branchId: user.branchId,
        avatarUrl: user.avatarUrl,
      },
    };
  }

  async refresh(rawToken: string, meta: RequestMeta) {
    const tokenHash = sha256(rawToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!stored) throw new UnauthorizedException('Сессия недействительна');

    if (stored.revokedAt) {
      // Reuse of a rotated token: revoke the whole family.
      await this.prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.log({
        type: 'AUTH_REFRESH_REUSE',
        entity: 'User',
        entityId: stored.userId,
        message: 'Повторное использование отозванного refresh-токена',
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      throw new UnauthorizedException('Сессия недействительна');
    }

    if (stored.expiresAt.getTime() <= Date.now() || !stored.user.isActive) {
      throw new UnauthorizedException('Сессия истекла');
    }

    const accessToken = await this.jwt.signAsync(
      { sub: stored.user.id, role: stored.user.role },
      { expiresIn: this.accessTtlSeconds() },
    );

    const newRawToken = randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
    const expiresAt = new Date(Date.now() + this.refreshTtlDays() * 86_400_000);

    const newToken = await this.prisma.$transaction(async (tx) => {
      const created = await tx.refreshToken.create({
        data: {
          userId: stored.userId,
          tokenHash: sha256(newRawToken),
          expiresAt,
          userAgent: meta.userAgent?.slice(0, 500),
          ip: meta.ip,
        },
      });
      await tx.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date(), replacedById: created.id },
      });
      return created;
    });

    return {
      accessToken,
      refreshToken: newRawToken,
      accessTokenExpiresIn: this.accessTtlSeconds(),
      refreshTokenId: newToken.id,
      user: {
        id: stored.user.id,
        email: stored.user.email,
        name: stored.user.name,
        role: stored.user.role,
        branchId: stored.user.branchId,
        avatarUrl: stored.user.avatarUrl,
      },
    };
  }

  async logout(rawToken: string | undefined, userId: string | null) {
    if (rawToken) {
      const tokenHash = sha256(rawToken);
      await this.prisma.refreshToken.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    if (userId) {
      await this.audit.log({
        type: 'AUTH_LOGOUT',
        entity: 'User',
        entityId: userId,
        actorId: userId,
        message: 'Выход из CRM',
      });
    }
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        branchId: true,
        avatarUrl: true,
        phone: true,
        isActive: true,
        lastLoginAt: true,
        branch: { select: { id: true, name: true } },
      },
    });
    if (!user || !user.isActive) throw new UnauthorizedException('Пользователь недоступен');
    return user;
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    meta: RequestMeta,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Пользователь не найден');

    const valid = await verify(user.passwordHash, currentPassword);
    if (!valid) throw new BadRequestException('Текущий пароль неверен');

    const passwordHash = await hash(newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.audit.log({
      type: 'AUTH_PASSWORD_CHANGED',
      entity: 'User',
      entityId: userId,
      actorId: userId,
      message: 'Пароль изменён, все сессии завершены',
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return { ok: true };
  }
}
