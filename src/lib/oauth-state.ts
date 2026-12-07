import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { NextResponse } from 'next/server'

const OAUTH_STATE_COOKIE_PATH = '/api/auth'
const OAUTH_STATE_COOKIE_MAX_AGE = 10 * 60

export function CreateOAuthState(): string {
  return randomBytes(32).toString('hex')
}

export function GetOAuthStateCookieName(provider: string): string {
  const safeProvider = /^[a-z0-9_-]+$/.test(provider)
    ? provider
    : createHash('sha256').update(provider).digest('hex')

  return `oauth_state_${safeProvider}`
}

function DigestState(state: string): Buffer {
  return createHash('sha256').update(state, 'utf8').digest()
}

/** Hash both values to fixed-size buffers before the constant-time comparison. */
export function VerifyOAuthState(
  queryState: string | null | undefined,
  cookieState: string | null | undefined
): boolean {
  if (!queryState || !cookieState) return false

  return timingSafeEqual(DigestState(queryState), DigestState(cookieState))
}

export function SetOAuthStateCookie(response: NextResponse, provider: string, state: string): void {
  response.cookies.set(GetOAuthStateCookieName(provider), state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: OAUTH_STATE_COOKIE_PATH,
    maxAge: OAUTH_STATE_COOKIE_MAX_AGE,
  })
}

export function ClearOAuthStateCookie(response: NextResponse, provider: string): void {
  response.cookies.set(GetOAuthStateCookieName(provider), '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: OAUTH_STATE_COOKIE_PATH,
    maxAge: 0,
    // Next.js ทำ Max-Age=0 หล่นเมื่อรวม cookie นี้กับที่ตั้งผ่าน cookies() ในคำตอบเดียวกัน
    expires: new Date(0),
  })
}
