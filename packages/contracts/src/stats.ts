import { z } from "zod";
import { emailResponseSchema } from "./emails";

export const dailyActivitySchema = z.object({
  date: z.string(),
  /** Accepted by the provider: `sent` plus `delivered`. */
  sent: z.number().int().min(0),
  delivered: z.number().int().min(0),
  failed: z.number().int().min(0),
});

export type DailyActivity = z.infer<typeof dailyActivitySchema>;

export const dashboardStatsSchema = z.object({
  totalEmails: z.number().int().min(0),
  sentToday: z.number().int().min(0),
  delivered: z.number().int().min(0),
  failed: z.number().int().min(0),
  /** Delivered over ALL emails. Stays near 0 while the provider reports no deliveries: prefer `acceptedRate`. */
  deliveryRate: z.number().min(0).max(100),
  /**
   * Percentage the provider accepted (`sent` or `delivered`) among emails with a known result
   * (those plus `failed`). `null` when there is none yet; absent from an API older than the dashboard.
   */
  acceptedRate: z.number().min(0).max(100).nullable().optional(),
  activeTemplates: z.number().int().min(0),
  recentActivity: z.array(dailyActivitySchema),
  recentEmails: z.array(emailResponseSchema),
});

export type DashboardStats = z.infer<typeof dashboardStatsSchema>;
