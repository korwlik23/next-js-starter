import { getSafeCallbackPath } from '@/utils/callback-url'

describe('getSafeCallbackPath', () => {
  it('keeps an internal path with its query string', () => {
    expect(getSafeCallbackPath('/invite?token=abc')).toBe('/invite?token=abc')
  })

  it.each([
    null,
    undefined,
    '',
    'dashboard',
    'https://evil.example',
    'javascript:alert(1)',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/.//evil.example',
  ])('falls back for %p', (value) => {
    expect(getSafeCallbackPath(value)).toBe('/dashboard')
  })
})
