import { calendarEventKindSchema, isoDateSchema } from '../../../../shared/schemas/common'
import { listCalendarEvents } from '../../../dao/calendar.dao'
import type { CalendarEventFilters } from '../../../dao/calendar.dao'
import { handleApiError, parseWithSchema, queryStringParam, requireActor } from '../../../utils/api'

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

    const rawKind = queryStringParam(query.kind)
    if (rawKind) {
      filters.kind = parseWithSchema(calendarEventKindSchema, rawKind)
    }

    return listCalendarEvents(actor, filters)
  } catch (error) {
    handleApiError(error)
  }
})
