import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { acceptedInput, durableJson } from './built.ts'

const schema = z.object({
  runner: z.enum(['vitest', 'jest']),
  packages: z.array(z.object({ name: z.string() })),
})

test('the accepted input is the schema’s output, copied and frozen', () => {
  const read = {
    runner: 'vitest',
    packages: [{ name: 'web', undeclared: true }],
    undeclared: 1,
  }
  const input = acceptedInput(
    schema,
    read,
    'Agent Plugin testing-guidance@0.1.0',
  )
  // Zod strips what the schema does not declare; that happens before the plugin prepares.
  assert.deepEqual(input, { runner: 'vitest', packages: [{ name: 'web' }] })
  assert.notEqual(input, read)
  assert.ok(Object.isFrozen(input))
  assert.ok(Object.isFrozen((input as typeof read).packages))
  assert.ok(Object.isFrozen((input as typeof read).packages[0]))
  assert.deepEqual(JSON.parse(JSON.stringify(input)), input)
})

test('input the schema rejects is refused with the plugin and the path', () => {
  assert.throws(
    () =>
      acceptedInput(
        schema,
        { runner: 'mocha', packages: [{}] },
        'Agent Plugin testing-guidance@0.1.0',
      ),
    (error: Error) =>
      error.message.startsWith(
        'readInput returned input that Agent Plugin testing-guidance@0.1.0 does not accept: ',
      ) &&
      error.message.includes('runner: ') &&
      error.message.includes('packages.0.name: '),
  )
  assert.throws(
    () =>
      acceptedInput(schema, undefined, 'Agent Plugin testing-guidance@0.1.0'),
    /does not accept/,
  )
})

test('a schema that validates asynchronously is refused', () => {
  const asynchronous = z.object({
    name: z.string().refine(async (name) => name.length > 0),
  })
  assert.throws(
    () =>
      acceptedInput(
        asynchronous,
        { name: 'web' },
        'Agent Plugin testing-guidance@0.1.0',
      ),
    /must validate synchronously/,
  )
})

// Each of these would be stored differently from what the plugin saw.
const notDurable: readonly [what: string, value: unknown, problem: RegExp][] = [
  [
    'an explicit undefined field',
    { runner: undefined },
    /Error: The input, at runner, is undefined/,
  ],
  ['undefined itself', undefined, /Error: The input is undefined/],
  ['NaN', { count: Number.NaN }, /at count, is NaN/],
  ['infinity', { count: Number.POSITIVE_INFINITY }, /at count, is Infinity/],
  ['negative zero', { count: -0 }, /at count, is negative zero/],
  // oxlint-disable-next-line no-sparse-arrays
  ['a missing array element', { list: [1, , 3] }, /at list, has no element 1/],
  ['a date', { at: new Date(0) }, /at at, is not a plain object/],
  ['a map', { by: new Map() }, /at by, is not a plain object/],
  [
    'a class instance',
    new (class Input {})(),
    /Error: The input is not a plain object/,
  ],
  ['a function', { read: () => 1 }, /at read, is a function/],
  ['a bigint', { count: 1n }, /at count, is a bigint/],
  ['a symbol key', { [Symbol('hidden')]: 1 }, /symbol or hidden key/],
  [
    'a hidden key',
    Object.defineProperty({}, 'hidden', { value: 1, enumerable: false }),
    /symbol or hidden key/,
  ],
  [
    'an array of a subclass',
    { list: new (class List extends Array<number> {})(1, 2) },
    /at list, is not a plain array/,
  ],
  [
    'an extra key on an array',
    Object.assign([1], { extra: true }),
    /has a key that is not an element/,
  ],
]

test('a value JSON would store differently is refused, never adjusted', () => {
  for (const [what, value, problem] of notDurable)
    assert.throws(() => durableJson(value, 'The input'), problem, what)
})

test('a value that contains itself is refused where it does, not followed', () => {
  const object: Record<string, unknown> = { name: 'web' }
  object.self = object
  const list: unknown[] = [1]
  list.push([list])
  const parent: Record<string, unknown> = { children: [] }
  ;(parent.children as unknown[]).push({ parent })
  for (const [value, problem] of [
    [
      object,
      /Error: The input, at self, refers back to a value that contains it/,
    ],
    [{ list }, /Error: The input, at list\[1\]\[0\], refers back to a value/],
    [
      parent,
      /Error: The input, at children\[0\]\.parent, refers back to a value/,
    ],
  ] as const)
    assert.throws(() => durableJson(value, 'The input'), problem)

  // A permissive schema lets such a value through; the adapter does not.
  assert.throws(
    () => acceptedInput(z.any(), object, 'Agent Plugin testing-guidance@0.1.0'),
    /Error: The input of Agent Plugin testing-guidance@0\.1\.0, at self, refers back/,
  )
})

test('one object reached twice is stored at each place', () => {
  const shared = { name: 'web' }
  const copy = durableJson(
    { first: shared, second: [shared, shared] },
    'The input',
  )
  assert.deepEqual(copy, {
    first: { name: 'web' },
    second: [{ name: 'web' }, { name: 'web' }],
  })
  assert.deepEqual(JSON.parse(JSON.stringify(copy)), copy)
})

test('a schema whose output is not JSON is refused before the plugin prepares', () => {
  const optional = z.object({ runner: z.string().optional() })
  assert.deepEqual(
    acceptedInput(optional, {}, 'Agent Plugin testing-guidance@0.1.0'),
    {},
  )
  assert.throws(
    () =>
      acceptedInput(
        optional,
        { runner: undefined },
        'Agent Plugin testing-guidance@0.1.0',
      ),
    /Error: The input of Agent Plugin testing-guidance@0\.1\.0, at runner, is undefined/,
  )
  const dated = z.object({ at: z.coerce.date() })
  assert.throws(
    () =>
      acceptedInput(dated, { at: 0 }, 'Agent Plugin testing-guidance@0.1.0'),
    /at at, is not a plain object/,
  )
})

test('JSON values are kept exactly, including an object without a prototype', () => {
  const bare = Object.assign(Object.create(null), { ['__proto__']: 1, a: [] })
  const copy = durableJson(bare, 'The input') as Record<string, unknown>
  assert.deepEqual(Object.keys(copy), ['__proto__', 'a'])
  assert.equal(Object.getPrototypeOf(copy), Object.prototype)
  for (const value of [null, true, 0, -1.5, '', 'a', [], {}, [[null]]])
    assert.deepEqual(durableJson(value, 'The input'), value)
})
