import { healthResponseSchema } from '../../shared/schemas/common'
import { BERLIN_TIMEZONE, nowUtcIso } from '../../shared/utils/dates'
import { getDatabaseHealth } from '../dao/health.dao'

export default defineEventHandler(() => {
  const database = getDatabaseHealth()

  return healthResponseSchema.parse({
    ok: database.journalMode === 'wal' && database.foreignKeys === 1,
    database,
    timezone: BERLIN_TIMEZONE,
    timestamp: nowUtcIso(),
  })
})
