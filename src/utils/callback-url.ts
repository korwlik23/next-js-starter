// origin สมมติ ใช้แค่ตรวจว่า path ที่รับมาไม่พาออกนอกแอป
const INTERNAL_ORIGIN = 'http://internal.invalid'

/**
 * คืน path ภายในแอปสำหรับพาผู้ใช้กลับหลังเข้าสู่ระบบ
 *
 * ตรวจด้วย URL parser แทนการดูตัวอักษรต้น เพราะเบราว์เซอร์อ่าน `/\evil.com`
 * และ `/<tab>/evil.com` เป็น URL ภายนอก
 */
export function getSafeCallbackPath(value: string | null | undefined, fallback = '/dashboard') {
  if (!value?.startsWith('/')) return fallback

  try {
    const url = new URL(value, INTERNAL_ORIGIN)
    if (url.origin !== INTERNAL_ORIGIN) return fallback

    const path = `${url.pathname}${url.search}${url.hash}`
    // normalize แล้วอาจกลายเป็น `//host` เช่น `/.//evil.com`
    return path.startsWith('//') ? fallback : path
  } catch {
    return fallback
  }
}
