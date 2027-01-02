import { closeDatabaseCleanly } from '../dao/schema-sync.dao'
import { waitForInFlightFlush } from '../tasks/jobs/flush'

const INTERVAL_MS = 30_000

export default defineNitroPlugin((nitroApp) => {
  if (process.env.BUN_TEST) {
    return
  }

  let isRunning = false
  let shuttingDown = false
  let shutdownPromise: Promise<void> | null = null
  const timer = setInterval(async () => {
    if (isRunning || shuttingDown) return
    isRunning = true
    try {
      await runTask('jobs:flush')
    } catch (error) {
      console.error('[scheduler] jobs:flush failed:', error)
    } finally {
      isRunning = false
    }
  }, INTERVAL_MS)

  if (typeof timer.unref === 'function') {
    timer.unref()
  }

  const shutdown = (): Promise<void> => {
    if (shutdownPromise) return shutdownPromise
    shuttingDown = true
    clearInterval(timer)
    shutdownPromise = (async () => {
      await waitForInFlightFlush()
      try {
        closeDatabaseCleanly()
      } catch (error) {
        console.error('[scheduler] closeDatabaseCleanly failed:', error)
      }
    })()
    return shutdownPromise
  }

  nitroApp.hooks.hook('close', shutdown)
})
