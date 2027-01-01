import { healthResponseSchema } from '../../shared/schemas/common'
import { BERLIN_TIMEZONE, nowUtcIso } from '../../shared/utils/dates'
import { getDatabaseHealth } from '../dao/schema-sync.dao'

export default defineEventHandler((event) => {
  const database = getDatabaseHealth()
  const version = String(useRuntimeConfig().public.commitHash || 'dev000')
  const ok = database.journalMode === 'wal' && database.foreignKeys === 1
  if (!ok) {
    setResponseStatus(event, 503)
  }

  return healthResponseSchema.parse({
    ok,
    version,
    database: {
      journalMode: database.journalMode,
      foreignKeys: database.foreignKeys,
    },
    timezone: BERLIN_TIMEZONE,
    timestamp: nowUtcIso(),
  })
})
