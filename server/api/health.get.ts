import { healthResponseSchema } from '../../shared/schemas/common'
import { BERLIN_TIMEZONE, nowUtcIso } from '../../shared/utils/dates'
import { normalizeCommitHash } from '../../shared/utils/version'
import { getDatabaseHealth } from '../dao/schema-sync.dao'

export default defineEventHandler((event) => {
  const version = normalizeCommitHash(useRuntimeConfig().public.commitHash)
  try {
    const database = getDatabaseHealth()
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
  } catch (error) {
    console.error('[health-check]', error instanceof Error ? error.message : 'Database error')
    setResponseStatus(event, 503)
    return {
      ok: false,
      version,
      database: {
        journalMode: 'unavailable',
        foreignKeys: 0,
      },
      timezone: BERLIN_TIMEZONE,
      timestamp: nowUtcIso(),
    }
  }
})
