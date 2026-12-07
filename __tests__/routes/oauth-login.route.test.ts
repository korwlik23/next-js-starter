import { GET } from '@/app/api/auth/[provider]/login/route'
import { IsProviderConfigured } from '@/lib/sso'

jest.mock('next/server', () => ({
  NextResponse: {
    redirect: jest.fn((url: URL | string) => ({
      status: 307,
      headers: new Headers({ location: String(url) }),
      cookies: { set: jest.fn() },
    })),
    json: jest.fn((body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      json: async () => body,
    })),
  },
}))

jest.mock('@/lib/sso', () => ({
  GetOAuthAuthorizeUrl: jest.fn((provider: string, callbackUrl: string, state: string) => {
    const url = new URL(`https://provider.example/${provider}/authorize`)
    url.searchParams.set('redirect_uri', callbackUrl)
    url.searchParams.set('state', state)
    return url.toString()
  }),
  IsProviderConfigured: jest.fn().mockReturnValue(true),
}))

describe('OAuth login redirect', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(IsProviderConfigured).mockReturnValue(true)
  })

  it('sets the provider state cookie to the state in the authorize redirect', async () => {
    const response = await GET(
      {} as any,
      {
        params: Promise.resolve({ provider: 'google' }),
      } as any
    )
    const location = response.headers.get('location')
    expect(location).toBeTruthy()
    const redirectUrl = new URL(location!)
    const cookieSet = response.cookies.set as unknown as jest.Mock
    const setCall = cookieSet.mock.calls.find(([name]: [string]) => name === 'oauth_state_google')

    expect(setCall).toBeDefined()
    expect(setCall[1]).toBe(redirectUrl.searchParams.get('state'))
  })

  it('sets the state cookie with the required attributes', async () => {
    const envProperty = jest.replaceProperty(process, 'env', {
      ...process.env,
      NODE_ENV: 'production',
    })

    try {
      const response = await GET(
        {} as any,
        {
          params: Promise.resolve({ provider: 'github' }),
        } as any
      )
      const cookieSet = response.cookies.set as unknown as jest.Mock
      const setCall = cookieSet.mock.calls.find(([name]: [string]) => name === 'oauth_state_github')

      expect(setCall?.[2]).toEqual({
        httpOnly: true,
        sameSite: 'lax',
        secure: true,
        path: '/api/auth',
        maxAge: 10 * 60,
      })
    } finally {
      envProperty.restore()
    }
  })
})
