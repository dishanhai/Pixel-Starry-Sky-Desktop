import { it, expect } from 'vitest'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AoskStore, TRACE_LIMIT } from './store'

// Explicitly synthetic host receipts. This benchmark measures local I/O and retention, not model latency.
it.runIf(process.env.PIXELSKY_AOSK_BENCH === '1')(
  'restores a long trace across multiple rotations',
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aosk-trace-bench-'))
    try {
      const id = 'session'
      await mkdir(join(dir, id))
      const store = new AoskStore(dir)
      await store.save(id, { task: null }, 0)
      const bytesBefore = process.memoryUsage().heapUsed
      const started = performance.now()
      const timings: number[] = []
      const total = 50_000
      for (let n = 0; n < total; n += 250) {
        const batch = Array.from({ length: 250 }, (_, i) => ({
          at: n + i,
          type: 'item_completed',
          ref: String(n + i),
          detail: 'tool completed',
        }))
        const t = performance.now()
        await store.append(id, batch)
        timings.push(performance.now() - t)
      }
      const ms = performance.now() - started
      const bytesAfter = process.memoryUsage().heapUsed
      const reopened = new AoskStore(dir)
      const target = join(dir, 'export.json')
      await reopened.export(id, target)
      const { trace: rows, archive: shards } = JSON.parse(await readFile(target, 'utf8')) as {
        trace: { ref: string }[]; archive: { data: { ref: string }[] }[]
      }
      const ids = new Set([...rows, ...shards.flatMap(s => s.data)].map(e => e.ref))
      expect(rows.length).toBe(TRACE_LIMIT)
      expect(ids.size).toBe(total)
      expect(ids.has('0') && ids.has(String(total - 1))).toBe(true)
      console.info(
        'AOSK_SYNTHETIC_TRACE',
        JSON.stringify({
          total,
          elapsedMs: ms,
          batchSize: 250,
          batchP95Ms: timings.sort((a, b) => a - b)[189],
          heapDeltaBytes: bytesAfter - bytesBefore,
        }),
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  60000,
)
