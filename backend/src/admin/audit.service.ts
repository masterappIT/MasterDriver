import { Inject, Injectable } from '@nestjs/common';
import type { AdminAuditCategory, AdminAuditQuery } from '@masterdriver/shared';
import type { Prisma } from '../../generated/prisma';
import { PrismaService } from '../prisma.service';

export const PAGE_SIZE = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const AUDIT_CATEGORY_PREFIXES: Record<AdminAuditCategory, string[]> = {
  AUTH: ['admin.login', 'admin.logout', 'admin.password'],
  ACCOUNTS: ['admin.account.'],
  USERS: ['user.', 'profile-page.', 'group-invite.', 'deal.', 'credits.', 'entitlement.', 'leads.'],
  ORDERS: ['order.'],
  BILLING: ['billing.'],
  CONTENT: ['ads.', 'settings.updateNotice', 'settings.appInterest', 'settings.appRelease'],
  CHANNELS: ['channels.', 'settings.developmentLogin', 'settings.appReviewLogin'],
  SETTINGS: ['settings.general', 'settings.limits', 'settings.logo', 'seo.'],
};

export interface AuditEntry {
  adminId: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  /** Never put passwords, keys or verification codes here. */
  detail?: Prisma.InputJsonValue;
  ip?: string;
}

@Injectable()
export class AuditService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async log(entry: AuditEntry, db: Prisma.TransactionClient = this.prisma) {
    await db.adminAuditLog.create({ data: entry });
  }

  async list(query: AdminAuditQuery) {
    const conditions: Prisma.AdminAuditLogWhereInput[] = [];
    if (query.action) conditions.push({ action: { startsWith: query.action } });
    if (query.category) {
      conditions.push({ OR: AUDIT_CATEGORY_PREFIXES[query.category].map((prefix) => ({ action: { startsWith: prefix } })) });
    }
    if (query.adminId) conditions.push({ adminId: query.adminId });
    if (query.from || query.to) {
      const createdAt: Prisma.DateTimeFilter = {};
      if (query.from) createdAt.gte = new Date(`${query.from}T00:00:00+08:00`);
      if (query.to) createdAt.lt = new Date(new Date(`${query.to}T00:00:00+08:00`).getTime() + DAY_MS);
      conditions.push({ createdAt });
    }
    if (query.q) {
      conditions.push({
        OR: [
          { targetId: { contains: query.q, mode: 'insensitive' } },
          { action: { contains: query.q, mode: 'insensitive' } },
          { ip: { contains: query.q } },
          { admin: { OR: [{ username: { contains: query.q, mode: 'insensitive' } }, { displayName: { contains: query.q, mode: 'insensitive' } }] } },
        ],
      });
    }
    const where: Prisma.AdminAuditLogWhereInput = conditions.length > 0 ? { AND: conditions } : {};
    const [total, rows, admins] = await Promise.all([
      this.prisma.adminAuditLog.count({ where }),
      this.prisma.adminAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        include: { admin: { select: { username: true, displayName: true } } },
      }),
      this.prisma.administrator.findMany({
        orderBy: { username: 'asc' },
        select: { id: true, username: true, displayName: true },
      }),
    ]);
    return {
      total,
      page: query.page,
      pageSize: PAGE_SIZE,
      admins,
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        admin: row.admin,
        targetType: row.targetType,
        targetId: row.targetId,
        detail: row.detail,
        ip: row.ip,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }
}
