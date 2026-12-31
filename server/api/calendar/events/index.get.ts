import { isoDateSchema } from '../../../../shared/schemas/common'
import { listCalendarEvents } from '../../../dao/calendar.dao'
import type { CalendarEventFilters } from '../../../dao/calendar.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../../utils/api'

function queryStringParam(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed ? trimmed : undefined
}

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const query = getQuery(event)
    const filters: CalendarEventFilters = {}

    const rawFrom = queryStringParam(query.from ?? query.fromDate)
    if (rawFrom) {
      filters.from = parseWithSchema(isoDateSchema, rawFrom)
    }

    const rawTo = queryStringParam(query.to ?? query.toDate)
    if (rawTo) {
      filters.to = parseWithSchema(isoDateSchema, rawTo)
    }

    return listCalendarEvents(actor, filters)
  } catch (error) {
    handleApiError(error)
  }
})
