import { DELETE } from '@/app/api/tenant/members/[id]/route'
import { DELETE as versionedDelete } from '@/app/api/v1/tenant/members/[id]/route'
import { withAuth } from '@/lib/authorize'
import { RemoveTeamMemberService } from '@/modules/tenant/membership.service'
import { errorResponse, noContentResponse, serverError } from '@/utils/api'

jest.mock('@/lib/authorize', () => ({
  withAuth: jest.fn((handler: (...args: any[]) => unknown) => handler),
}))
jest.mock('@/modules/tenant/membership.service', () => ({ RemoveTeamMemberService: jest.fn() }))
jest.mock('@/i18n/server', () => ({
  getLocaleFromRequest: jest.fn(() => 'en'),
  translate: jest.fn((_locale: string, key: string) => key),
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))
jest.mock('@/utils/api', () => ({
  noContentResponse: jest.fn(() => ({ status: 204 })),
  errorResponse: jest.fn((message: string, status: number, code: string) => ({
    status,
    body: { message, code },
  })),
  serverError: jest.fn((message: string) => ({ status: 500, body: { message } })),
}))

const authOptions = jest.mocked(withAuth).mock.calls[0]?.[1]
const removeMember = jest.mocked(RemoveTeamMemberService)

function invokeDelete() {
  return DELETE(
    { headers: new Headers() } as any,
    {
      params: Promise.resolve({ id: 'target-1' }),
      user: { userId: 'actor-1' },
    } as any
  )
}

describe('DELETE /api/tenant/members/[id]', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    removeMember.mockResolvedValue(undefined)
  })

  it('requires the existing user.update permission', () => {
    expect(authOptions).toEqual({ permission: 'user.update' })
  })

  it('re-exports the handler under /api/v1', () => {
    expect(versionedDelete).toBe(DELETE)
  })

  it('delegates the authenticated actor and target id, then returns 204', async () => {
    const response = await invokeDelete()

    expect(removeMember).toHaveBeenCalledWith('actor-1', 'target-1')
    expect(noContentResponse).toHaveBeenCalled()
    expect(response.status).toBe(204)
  })

  it.each([
    ['TEAM_MEMBER_NOT_FOUND', 404, 'teamMemberNotFound'],
    ['TEAM_CANNOT_REMOVE_SELF', 400, 'teamCannotRemoveSelf'],
    ['TEAM_REMOVE_FORBIDDEN', 403, 'teamRemoveForbidden'],
  ])('maps %s to its documented status and API message', async (code, status, messageKey) => {
    removeMember.mockRejectedValue(Object.assign(new Error(code), { code, status }))

    const response = await invokeDelete()

    expect(errorResponse).toHaveBeenCalledWith(`api.messages.${messageKey}`, status, code)
    expect(response).toMatchObject({ status, body: { code } })
  })

  it('hides unexpected service errors behind a generic server response', async () => {
    removeMember.mockRejectedValue(new Error('database details'))

    const response = await invokeDelete()

    expect(serverError).toHaveBeenCalledWith('api.messages.teamMemberRemoveError')
    expect(response.status).toBe(500)
  })
})
