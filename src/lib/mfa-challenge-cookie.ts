import type { NextResponse } from 'next/server'

const MFA_CHALLENGE_COOKIE = 'mfa_challenge'
const MFA_CHALLENGE_COOKIE_PATH = '/api/auth/mfa'

export function GetMfaChallengeCookieName(): string {
  return MFA_CHALLENGE_COOKIE
}

export function SetMfaChallengeCookie(
  response: NextResponse,
  challengeId: string,
  expiresAt: Date
): void {
  response.cookies.set(GetMfaChallengeCookieName(), challengeId, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: MFA_CHALLENGE_COOKIE_PATH,
    expires: expiresAt,
  })
}

export function ClearMfaChallengeCookie(response: NextResponse): void {
  response.cookies.set(GetMfaChallengeCookieName(), '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: MFA_CHALLENGE_COOKIE_PATH,
    maxAge: 0,
    expires: new Date(0),
  })
}
