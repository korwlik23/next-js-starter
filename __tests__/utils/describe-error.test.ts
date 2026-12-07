import { describeError } from '@/utils/describe-error'

describe('describeError', () => {
  it('keeps the cause of a failure in serialised logs', () => {
    const error = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })

    expect(JSON.parse(JSON.stringify(describeError(error)))).toEqual({
      name: 'TypeError',
      code: 'ECONNREFUSED',
      reason: 'fetch failed',
    })
  })

  it('drops query arguments and response bodies', () => {
    const query = new Error('Invalid call:\n{ access_token: "secret" }\n\nUnique constraint failed')
    const body = new SyntaxError('Unexpected token, "secret" is not valid JSON')

    expect(JSON.stringify([describeError(query), describeError(body)])).not.toContain('secret')
    expect(describeError(query).reason).toBe('Unique constraint failed')
  })
})
