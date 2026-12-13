// ────────────────────────────────────────
// Usage Limit — ระบบนับ/จำกัด usage ต่อ tenant
// ใช้ตรวจสอบว่า tenant ใช้ resource เกิน limit หรือไม่
// ────────────────────────────────────────

import prisma from '@/lib/prisma'
import { PLAN_LIMITS } from '@/lib/feature-gate'
import { logger } from '@/lib/logger'
import { describeError } from '@/utils/describe-error'

interface UsageCheckResult {
  /** อนุญาตให้ทำได้หรือไม่ */
  is_allowed: boolean
  /** จำนวนที่ใช้ไปแล้ว */
  current_usage: number
  /** limit สูงสุด */
  max_limit: number
  /** จำนวนที่เหลือ */
  remaining: number
}

/**
 * จำนวนสมาชิกที่ใช้งานอยู่เทียบกับ limit ของ plan สำหรับแสดงผล
 * ถ้าอ่านข้อมูลไม่ได้จะ throw ไม่ตอบว่า "อนุญาต"
 * การบังคับ limit ตอนเพิ่มสมาชิกใช้ assertSeatAvailable ใน transaction (modules/billing/seats)
 */
export async function CheckUserLimit(tenant_id: string): Promise<UsageCheckResult> {
  try {
    // ดึง plan ปัจจุบันของ tenant
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenant_id },
    })

    const plan = tenant?.plan ?? 'free'
    const max_limit = (PLAN_LIMITS[plan] ?? PLAN_LIMITS.free).max_users

    // นับคน ไม่ใช่แถว role เพราะหนึ่งคนมีได้หลาย role
    const current_usage = await prisma.user.count({
      where: { tenantId: tenant_id, isActive: true, deletedAt: null },
    })

    const remaining = Math.max(0, max_limit - current_usage)

    return {
      is_allowed: current_usage < max_limit,
      current_usage,
      max_limit,
      remaining,
    }
  } catch (error) {
    logger.error('[UsageLimit] Failed to check user limit', {
      error: describeError(error),
      tenant_id,
    })
    throw error
  }
}

/**
 * ตรวจสอบขนาดไฟล์อัปโหลด (MB)
 */
export function CheckFileUploadLimit(plan: string, file_size_mb: number): boolean {
  const max_size = PLAN_LIMITS[plan]?.file_upload_size_mb ?? 10
  return file_size_mb <= max_size
}
