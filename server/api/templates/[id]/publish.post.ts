import { publishTemplateSchema } from '../../../../shared/schemas/courses'
import { publishTemplate } from '../../../dao/templates.dao'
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
    const input = parseWithSchema(publishTemplateSchema, rawBody)
    const created = publishTemplate(actor, id, input)
    setResponseStatus(event, 201)
    return created
  } catch (error) {
    handleApiError(error)
  }
})
