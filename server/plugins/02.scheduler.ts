import { closeDatabaseCleanly } from '../dao/schema-sync.dao'
import { waitForInFlightFlush } from '../tasks/jobs/flush'

const INTERVAL_MS = 30_000

export default defineNitroPlugin((nitroApp) => {
  if (process.env.BUN_TEST) {
    return
  }

  let isRunning = false
  let shuttingDown = false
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

  const shutdown = async () => {
    if (shuttingDown) return
    shuttingDown = true
    clearInterval(timer)
    await waitForInFlightFlush()
    try {
      closeDatabaseCleanly()
    } catch (error) {
      console.error('[scheduler] closeDatabaseCleanly failed:', error)
    }
  }

  nitroApp.hooks.hook('close', shutdown)

  if (process.env.NODE_ENV === 'production') {
    const handleSignal = () => {
      void shutdown().finally(() => {
        process.exit(0)
      })
    }
    process.once('SIGTERM', handleSignal)
    process.once('SIGINT', handleSignal)
  }
})
