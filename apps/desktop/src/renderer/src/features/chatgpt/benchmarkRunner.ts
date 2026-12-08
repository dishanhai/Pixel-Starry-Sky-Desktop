/** Each worker claims one independent item at a time; all in-flight items settle before the run ends. */
export async function runBenchmarkJobs<T>(
  items: readonly T[],
  concurrency: number,
  canContinue: () => boolean,
  execute: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length && canContinue()) {
      const index = next++
      await execute(items[index]!, index)
    }
  }))
}
