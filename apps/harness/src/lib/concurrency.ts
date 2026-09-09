export async function settleWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency: number
): Promise<Array<PromiseSettledResult<T>>> {
  const results = new Array<PromiseSettledResult<T>>(tasks.length)
  let nextIndex = 0

  async function worker(): Promise<void> {
    while (nextIndex < tasks.length) {
      const index = nextIndex
      nextIndex += 1

      try {
        results[index] = {
          status: 'fulfilled',
          value: await tasks[index]()
        }
      }
      catch (reason) {
        results[index] = {
          status: 'rejected',
          reason
        }
      }
    }
  }

  const workerCount = Math.min(concurrency, tasks.length)

  await Promise.all(
    Array.from({ length: workerCount }, () => worker())
  )

  return results
}
