import {writeFileSync} from 'node:fs'
import schema from '../../src/utils/ai/gateway/evaluationManifest.cjs'

export type Scalar = string | number | boolean | null
export type Group<A extends Scalar[]> = {
    name: string
    kind: 'boundary' | 'differential' | 'property'
    inputs: readonly A[] | ((seed: number) => Iterable<A>)
}
export type Suite<A extends Scalar[]> = {
    path: `/${string}.ts` | `/${string}.js`
    symbol: string
    source: string
    reference: (...args: A) => Scalar
    criteria: Group<A>[]
}

function encode(value: Scalar) {
    if (value !== null && !['boolean','string','number'].includes(typeof value)) {
        throw Error('Only synchronous scalar values are supported')
    }
    if (typeof value === 'number' && (Object.is(value, -0) || !Number.isFinite(value))) {
        return {number: Object.is(value, -0) ? '-0' : String(value)}
    }
    return value
}

// The compiled fixture contains data only. The existing host parser remains authoritative.
export function compileSuite<A extends Scalar[]>(suite: Suite<A>, seed: number) {
    if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff) throw Error('Invalid seed')
    const names = new Set<string>()
    let count = 0
    const criteria = suite.criteria.map(({name, kind, inputs}) => {
        if (names.has(name)) throw Error('Duplicate criterion')
        names.add(name)
        const cases = []
        for (const args of typeof inputs === 'function' ? inputs(seed) : inputs) {
            if (++count > schema.limit || args.length > 8) throw Error('Case budget exceeded')
            const expected = suite.reference(...args)
            if (!Object.is(expected, suite.reference(...args))) throw Error('Unstable reference in ' + name)
            cases.push([args.map(encode), encode(expected)])
        }
        if (!cases.length) throw Error('Empty criterion')
        return {name, kind, cases}
    })
    if (!criteria.length || criteria.length > 16) throw Error('Invalid criterion count')
    const contract = schema.manifest.parse({version: 1, path: suite.path, symbol: suite.symbol, seed, source: suite.source, criteria})
    if (Buffer.byteLength(JSON.stringify(contract)) > schema.maxBytes) throw Error('Suite exceeds 512 KiB')
    return contract
}

// Only run this in a trusted authoring process. The desktop app never loads TypeScript suites.
export function writeSuite<A extends Scalar[]>(file: string, suite: Suite<A>, seed: number) {
    if (!file.endsWith('.fdo-eval')) throw Error('Choose a .fdo-eval destination')
    const bytes = JSON.stringify(compileSuite(suite, seed))
    if (JSON.stringify(compileSuite(suite, seed)) !== bytes) throw Error('Unstable generation for this seed')
    writeFileSync(file, bytes, {mode: 0o600, flag: 'wx'})
}
