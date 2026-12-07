import { authConfig } from '@/config/auth.config'

jest.mock('@/lib/env', () => ({
  env: {
    JWT_ACCESS_EXPIRES: '15m',
    JWT_REFRESH_EXPIRES: '7d',
    REQUIRE_EMAIL_VERIFICATION: false,
  },
}))

describe('public auth routes', () => {
  it('allows the invite and password reset pages and invitation preview/accept APIs', () => {
    expect(authConfig.publicRoutes).toEqual(
      expect.arrayContaining([
        '/invite',
        '/reset-password',
        '/api/invitations/preview',
        '/api/invitations/accept',
        '/api/v1/invitations/preview',
        '/api/v1/invitations/accept',
      ])
    )
  })

  it('does not expose invitation cancellation or an entire invitations API prefix', () => {
    expect(authConfig.publicRoutes).not.toContain('/api/tenant/invite')
    expect(authConfig.publicRoutes).not.toContain('/api/invitations')
    expect(authConfig.publicRoutes).not.toContain('/api/v1/invitations')
  })
})
