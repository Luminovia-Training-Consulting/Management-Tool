import { createCalendarEventSchema } from '../../../../shared/schemas/calendar'
import { createCalendarEvent } from '../../../dao/calendar.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(createCalendarEventSchema, rawBody)
    const created = createCalendarEvent(actor, input)
    setResponseStatus(event, 201)
    return created
  } catch (error) {
    handleApiError(error)
  }
})
