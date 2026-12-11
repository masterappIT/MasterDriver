import { z } from 'zod';

/** The groups a user can turn off in 通知設定; NotificationGroup in the schema. */
export const NOTIFICATION_GROUPS = ['DISPATCHED', 'CLAIMED', 'BOOKINGS', 'SUPPORT', 'POOL'] as const;
export type NotificationGroup = (typeof NOTIFICATION_GROUPS)[number];

export const PUSH_PLATFORMS = ['IOS', 'ANDROID'] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];

export const pushTokenRegisterSchema = z.object({
  platform: z.enum(PUSH_PLATFORMS),
  token: z.string().trim().min(16).max(512),
  appVersion: z.string().trim().min(1).max(32).optional(),
});
export type PushTokenRegister = z.infer<typeof pushTokenRegisterSchema>;

export const pushTokenRemoveSchema = z.object({
  token: z.string().trim().min(16).max(512).optional(),
});
export type PushTokenRemove = z.infer<typeof pushTokenRemoveSchema>;

/** How many notifications the list returns, newest first. */
export const NOTIFICATION_PAGE_SIZE = 50;
/** Notifications older than this are removed. */
export const NOTIFICATION_KEEP_DAYS = 90;

export const notificationSettingsSchema = z.object({
  off: z.array(z.enum(NOTIFICATION_GROUPS)).max(NOTIFICATION_GROUPS.length),
});
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;

/** Mark one notification read (`id`), or every one (`all`). */
export const notificationReadSchema = z.union([z.object({ id: z.string().min(1).max(40) }), z.object({ all: z.literal(true) })]);
export type NotificationRead = z.infer<typeof notificationReadSchema>;
