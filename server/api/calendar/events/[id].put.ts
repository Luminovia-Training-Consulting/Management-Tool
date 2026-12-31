import { updateCalendarEventSchema } from '../../../../shared/schemas/calendar'
import { updateCalendarEvent } from '../../../dao/calendar.dao'
import {
  handleApiError,
  parseWithSchema,
  requireActor,
  requireRouteParam,
} from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateCalendarEventSchema, rawBody)
    return updateCalendarEvent(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
