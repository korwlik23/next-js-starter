import { VerifyOAuthState } from '@/lib/oauth-state'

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
