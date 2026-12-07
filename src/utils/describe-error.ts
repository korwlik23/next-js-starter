/**
 * สรุป error สำหรับลง log โดยไม่พาข้อมูลลับติดไปด้วย
 *
 * ส่ง Error ซ้อนใน object ให้ logger ตรง ๆ จะเหลือแค่ `{}` ใน JSON ส่วนข้อความเต็มของ
 * Prisma มีค่าที่ส่งเข้า query และ SyntaxError จาก JSON มีเนื้อคำตอบบางส่วน
 */
export function describeError(error: unknown) {
  if (!(error instanceof Error)) return { name: 'UnknownError' }

  const { code, cause } = error as Error & { code?: unknown; cause?: { code?: unknown } }
  return {
    name: error.name,
    code: code ?? cause?.code,
    // สาเหตุจริงของ Prisma อยู่บรรทัดสุดท้าย บรรทัดก่อนหน้าคือ query
    reason: error instanceof SyntaxError ? undefined : error.message.trim().split('\n').pop(),
  }
}
