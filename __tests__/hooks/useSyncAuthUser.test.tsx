import { renderHook, waitFor } from '@testing-library/react'
import { useSyncAuthUser } from '@/hooks/useSyncAuthUser'
import { api } from '@/services/apiClient'
import { useAuthStore } from '@/store/authStore'

jest.mock('@/services/apiClient', () => ({ api: { get: jest.fn() } }))

const getMock = jest.mocked(api.get)
const sessionUser = { id: 'user_1', name: 'Session User', email: 'a@x.test', roles: ['member'] }

function respondWith(data: typeof sessionUser | null) {
  getMock.mockResolvedValue({
    data,
    error: data ? null : 'x',
    code: null,
    status: data ? 200 : 401,
  })
}

describe('useSyncAuthUser', () => {
  beforeEach(() => {
    getMock.mockReset()
    useAuthStore.setState({ user: null })
  })

  it('fills an empty store after an SSO redirect', async () => {
    respondWith(sessionUser)
    renderHook(() => useSyncAuthUser())
    await waitFor(() => expect(useAuthStore.getState().user).toEqual(sessionUser))
  })

  it('replaces a different user left in the browser', async () => {
    useAuthStore.setState({ user: { ...sessionUser, id: 'user_2', name: 'Previous User' } })
    respondWith(sessionUser)
    renderHook(() => useSyncAuthUser())
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe('user_1'))
  })

  it.each([
    ['the same user', sessionUser],
    ['a failed request', null],
  ])('keeps stored data for %s', async (_name, response) => {
    const stored = { ...sessionUser, tenant: { id: 't1', name: 'Acme', plan: 'pro' } }
    useAuthStore.setState({ user: stored })
    respondWith(response)
    renderHook(() => useSyncAuthUser())
    await waitFor(() => expect(getMock).toHaveBeenCalled())
    await Promise.resolve()
    expect(useAuthStore.getState().user).toEqual(stored)
  })
})
