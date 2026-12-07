import { GetOAuthUserInfo } from '@/lib/sso'
import { logger } from '@/lib/logger'

jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}))

function jsonResponse(data: unknown, ok = true) {
  return { ok, json: async () => data } as Response
}

describe('GetOAuthUserInfo', () => {
  const fetchMock = jest.spyOn(global, 'fetch')

  beforeEach(() => {
    jest.clearAllMocks()
  })

  afterAll(() => {
    jest.restoreAllMocks()
  })

  it('returns a normalized Google email only when email_verified is true', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        sub: 'google-user-1',
        email: '  User@Example.COM  ',
        email_verified: true,
        name: 'User',
      })
    )

    await expect(GetOAuthUserInfo('google', 'provider-token')).resolves.toMatchObject({
      provider_id: 'google-user-1',
      email: 'user@example.com',
    })
  })

  it.each([false, undefined])(
    'does not trust a Google email when email_verified is %s',
    async (emailVerified) => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          sub: 'google-user-1',
          email: 'user@example.com',
          email_verified: emailVerified,
          name: 'User',
        })
      )

      await expect(GetOAuthUserInfo('google', 'provider-token')).resolves.toMatchObject({
        provider_id: 'google-user-1',
        email: null,
      })
    }
  )

  it('accepts the string "true" as a verified Google email flag', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        sub: 'google-user-1',
        email: ' USER@EXAMPLE.COM ',
        email_verified: 'true',
        name: 'User',
      })
    )

    await expect(GetOAuthUserInfo('google', 'provider-token')).resolves.toMatchObject({
      email: 'user@example.com',
    })
  })

  it('uses GitHub primary verified email instead of the private profile email', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ id: 42, email: null, name: 'User', login: 'user', avatar_url: null })
      )
      .mockResolvedValueOnce(
        jsonResponse([
          { email: 'other@example.com', primary: false, verified: true },
          { email: '  USER@Example.COM ', primary: true, verified: true },
        ])
      )

    await expect(GetOAuthUserInfo('github', 'provider-token')).resolves.toMatchObject({
      provider_id: '42',
      email: 'user@example.com',
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.github.com/user/emails')
  })

  it('ignores an unverified GitHub primary email and the profile email', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ id: 42, email: 'private@example.com', name: 'User', avatar_url: null })
      )
      .mockResolvedValueOnce(
        jsonResponse([{ email: 'user@example.com', primary: true, verified: false }])
      )

    await expect(GetOAuthUserInfo('github', 'provider-token')).resolves.toMatchObject({
      provider_id: '42',
      email: null,
    })
  })

  it('returns the GitHub profile with a null email when the emails request fails', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ id: 42, email: 'private@example.com', name: 'User', avatar_url: null })
      )
      .mockRejectedValueOnce(new Error('request failed'))

    await expect(GetOAuthUserInfo('github', 'provider-token')).resolves.toMatchObject({
      provider_id: '42',
      email: null,
      name: 'User',
    })
  })

  it.each([
    ['google', { email: 'user@example.com', email_verified: true }],
    ['github', { email: 'private@example.com' }],
  ])('returns null for %s profiles without a usable provider id', async (provider, profile) => {
    fetchMock.mockResolvedValueOnce(jsonResponse(profile))

    await expect(GetOAuthUserInfo(provider, 'provider-token')).resolves.toBeNull()
  })

  it('does not include provider tokens or response email data in error logs', async () => {
    fetchMock.mockRejectedValueOnce(new Error('token=provider-token email=user@example.com'))

    await GetOAuthUserInfo('google', 'provider-token')

    const logs = JSON.stringify(jest.mocked(logger.error).mock.calls)
    expect(logs).not.toContain('provider-token')
    expect(logs).not.toContain('user@example.com')
  })
})
