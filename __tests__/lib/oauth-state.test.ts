import type { NextResponse } from 'next/server'
import { ClearOAuthStateCookie, VerifyOAuthState } from '@/lib/oauth-state'

describe('VerifyOAuthState', () => {
  it('accepts matching non-empty states', () => {
    expect(VerifyOAuthState('a'.repeat(64), 'a'.repeat(64))).toBe(true)
  })

  it('rejects missing or different state values', () => {
    expect(VerifyOAuthState(null, 'saved-state')).toBe(false)
    expect(VerifyOAuthState('query-state', null)).toBe(false)
    expect(VerifyOAuthState('query-state', 'cookie-state')).toBe(false)
  })

  it('rejects values with different lengths without throwing', () => {
    expect(() => VerifyOAuthState('short', 'a much longer state')).not.toThrow()
    expect(VerifyOAuthState('short', 'a much longer state')).toBe(false)
  })
})

describe('ClearOAuthStateCookie', () => {
  // Next.js drops Max-Age=0 when it merges this cookie with ones set through cookies()
  it('expires the cookie by date as well as by max age', () => {
    const set = jest.fn()
    ClearOAuthStateCookie({ cookies: { set } } as unknown as NextResponse, 'google')

    expect(set).toHaveBeenCalledWith(
      'oauth_state_google',
      '',
      expect.objectContaining({ maxAge: 0, expires: new Date(0), path: '/api/auth' })
    )
  })
})
