import { updateCourseTemplateSchema } from '../../../shared/schemas/courses'
import { updateTemplate } from '../../dao/templates.dao'
import { handleApiError, parseWithSchema, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateCourseTemplateSchema, rawBody)
    return updateTemplate(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
