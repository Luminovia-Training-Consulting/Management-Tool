import { updateLecturerPayoutSchema } from '../../../../shared/schemas/auth'
import { updateLecturerPayout } from '../../../dao/lecturers.dao'
import {
  handleApiError,
  parseWithSchema,
  requireAdminActor,
  requireRouteParam,
} from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateLecturerPayoutSchema, rawBody)
    return updateLecturerPayout(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
