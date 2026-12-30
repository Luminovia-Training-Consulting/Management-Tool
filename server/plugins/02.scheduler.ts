const INTERVAL_MS = 30_000

export default defineNitroPlugin((nitroApp) => {
  if (process.env.BUN_TEST || process.env.VITEST) {
    return
  }

  let isRunning = false
  const timer = setInterval(async () => {
    if (isRunning) return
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

  nitroApp.hooks.hook('close', () => {
    clearInterval(timer)
  })
})
