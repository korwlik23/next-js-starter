import en from '../messages/en.json'
import ja from '../messages/ja.json'
import th from '../messages/th.json'

function flatten(node: object, prefix = ''): [string, string][] {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [[prefix + key, value] as [string, string]]
      : flatten(value, `${prefix}${key}.`)
  )
}

const locales = { en, th, ja }

describe.each(Object.entries(locales))('messages/%s.json', (_locale, messages) => {
  const entries = flatten(messages)

  it('has no text destroyed by a wrong file encoding', () => {
    const broken = entries.filter(([, text]) => /\?{3,}|\uFFFD/.test(text)).map(([key]) => key)
    expect(broken).toEqual([])
  })

  it('has the same keys as English', () => {
    const keys = entries.map(([key]) => key).sort()
    expect(keys).toEqual(
      flatten(en)
        .map(([key]) => key)
        .sort()
    )
  })
})
