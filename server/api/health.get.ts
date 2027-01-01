import { healthResponseSchema } from '../../shared/schemas/common'
import { BERLIN_TIMEZONE, nowUtcIso } from '../../shared/utils/dates'
import { getDatabaseHealth } from '../dao/schema-sync.dao'

export default defineEventHandler(() => {
  const database = getDatabaseHealth()
  const version = String(useRuntimeConfig().public.commitHash || 'dev000')

  return healthResponseSchema.parse({
    ok: database.journalMode === 'wal' && database.foreignKeys === 1,
    version,
    database: {
      journalMode: database.journalMode,
      foreignKeys: database.foreignKeys,
    },
    timezone: BERLIN_TIMEZONE,
    timestamp: nowUtcIso(),
  })
})
