import { courseTemplateSchema } from '../../../shared/schemas/courses'
import { createTemplate } from '../../dao/templates.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(courseTemplateSchema, rawBody)
    const created = createTemplate(actor, input)
    setResponseStatus(event, 201)
    return created
  } catch (error) {
    handleApiError(error)
  }
})
