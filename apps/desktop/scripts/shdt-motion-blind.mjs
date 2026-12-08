import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

if (process.argv.length !== 4) throw Error('Usage: shdt-motion-blind.mjs SHDT_EXECUTABLE NEW_DIRECTORY')
const executable = resolve(process.argv[2])
const out = resolve(process.argv[3])
mkdirSync(out)
const input = join(out, 'blind.jsonl')
const output = join(out, 'blind-report.json')
const rows = [
  {
    schema: 'shdt.motion.v1',
    clock: 'capture-relative-monotonic',
    source: 'shdt-pixelsky-test-cases',
    mode: 'fixture',
    sample_kind: 'callback',
  },
]

// The analyzer gets only numbered traces; classifications stay in assertions, not in the input.
const tests = [
  {
    id: 'X1',
    samples: [
      [10, 0.1],
      [26, 0.3],
      [42, 0.5],
      [58, 0.8],
      [74, 1],
    ],
    stall: 0,
    freeze: 0,
  },
  {
    id: 'X2',
    samples: [
      [10, 0.1],
      [26, 0.3],
      [106, 0.9],
      [122, 1],
    ],
    stall: 1,
    freeze: 0,
  },
  {
    id: 'X3',
    samples: [
      [10, 0],
      [26, 0],
      [106, 0],
      [122, 0],
    ],
    static: true,
    stall: 0,
    freeze: 0,
  },
  {
    id: 'X4',
    samples: [[10, 0.1], ...Array.from({ length: 7 }, (_, n) => [26 + 16 * n, 0.5]), [138, 0.9], [154, 1]],
    stall: 0,
    freeze: 1,
  },
  {
    id: 'X5',
    samples: [
      [10, 0.1],
      [26, 0.3],
      [106, 0.9],
      [122, 1],
    ],
    gap: true,
    stall: 0,
    freeze: 0,
  },
  {
    id: 'X6',
    samples: [
      [10, 0.1],
      [26, 0.3],
    ],
    noEnd: true,
    stall: 0,
    freeze: 0,
  },
]
for (const { id } of tests) rows.push({ t_ms: 0, event: 'plan', case: id, checks: [] })
for (const [i, test] of tests.entries()) {
  const { id, samples, gap, noEnd } = test
  const offset = i * 300
  rows.push({ t_ms: offset, event: 'begin', id, case: id, expected: test.static ? 'static' : 'motion' })
  for (const [t_ms, progress] of samples) {
    if (gap && t_ms === 106) rows.push({ t_ms: offset + 57, event: 'gap', id })
    rows.push({ t_ms: offset + t_ms, event: 'sample', id, progress })
  }
  if (!noEnd) rows.push({ t_ms: offset + samples.at(-1)[0] + 1, event: 'end', id })
}
writeFileSync(input, rows.map(x => JSON.stringify(x)).join('\n') + '\n', { flag: 'wx' })
const result = spawnSync(
  executable,
  ['motion', '--events', input, '--fps', '60', '--json-out', output, '--out', join(out, 'blind-report.md')],
  { encoding: 'utf8' },
)
if (result.error) throw result.error
assert.equal(result.status, 0, result.stderr)
const report = JSON.parse(readFileSync(output, 'utf8'))
const results = []
for (const test of tests) {
  const item = report.executions.find(item => item.id === test.id)
  assert(item, test.id)
  const expected = test.gap || test.noEnd ? 'indeterminate' : test.static ? 'expected-stillness' : 'motion-observed'
  assert.equal(item.observation, expected, test.id)
  assert.equal(item.sample_stalls.length, test.stall, test.id)
  assert.equal(item.local_freeze_candidates.length, test.freeze, test.id)
  assert.equal(item.diagnostics_complete, !test.gap && !test.noEnd, test.id)
  if (test.stall) assert.equal(item.sample_stalls[0].interval_ms, 80, test.id)
  if (test.noEnd) assert.equal(item.end_ms, null, test.id)
  results.push({ case: test.id, observation: expected, sampleStalls: test.stall, localFreezeCandidates: test.freeze })
}

const gated = spawnSync(executable, ['motion', '--events', input, '--fps', '60', '--gate', 'complete'], {
  encoding: 'utf8',
})
if (gated.error) throw gated.error
assert.equal(gated.status, 1, 'A capture gap or timeout must not pass the completeness gate.')
console.log(JSON.stringify({ mode: 'fixture', accepted: results, incompleteGateRejected: true }))
