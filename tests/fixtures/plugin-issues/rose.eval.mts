import type {Suite} from '../../../scripts/evaluations/suite.mts'

type Pair = [number, number]

function* signedDecimals(seed: number): Generator<Pair> {
    const sample = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        return seed % 20001 - 10000
    }
    for (let i = 0; i < 384; i++) yield [sample() / 1000, sample() / 10000]
}

// The trusted author supplies an independent implementation of the spec.
// No reference code, grader, or case file goes into the plugin or provider context.
export function rose(reference: (...args: Pair) => number): Suite<Pair> {
    return {
        path: '/logic.ts',
        symbol: 'add',
        source: 'Displayed decimal reference v1',
        reference,
        criteria: [
            {name: 'Signed decimal sums', kind: 'differential', inputs: signedDecimals},
            {name: 'Cancellation', kind: 'boundary', inputs: [
                [2.77, -2.76], [-0.10000000000000003, 0.1], [7.3, -7.3], [-31.71, 31.7],
            ]},
            {name: 'Exponents', kind: 'boundary', inputs: [
                [3e-9, 8e-9], [-4e-7, 5e-8], [0.052, 8.2e-8], [1e-30, -9e-31],
            ]},
            {name: 'Significant digits', kind: 'boundary', inputs: [
                [9.876543210123457, 0.000000000000002], [1.0000000000000002, 0], [0.2234567891234567, 0.2],
            ]},
            {name: 'Zero signs', kind: 'boundary', inputs: [[-0, -0], [-0, 0], [0, -0], [0, 0]]},
            {name: 'Range boundaries', kind: 'boundary', inputs: [
                [Number.MIN_VALUE, Number.MIN_VALUE], [-Number.MIN_VALUE, 0], [Number.MAX_SAFE_INTEGER - 2, 2],
            ]},
            {name: 'Outside safe range', kind: 'boundary', inputs: [
                [1e25, 0.6], [-Infinity, 2], [NaN, 0], [Infinity, -Infinity], [Number.MAX_VALUE, Number.MAX_VALUE],
            ]},
        ],
    }
}
