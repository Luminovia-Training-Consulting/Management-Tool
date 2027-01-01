import { isManagementRole } from '../../../shared/schemas/common'
import { executeImportRequestSchema } from '../../../shared/schemas/import-export'
import { executeCourseImportWithProvisioning } from '../../dao/course-import.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    if (!isManagementRole(actor.role) && actor.role !== 'company') {
      throw createError({
        statusCode: 403,
        statusMessage: 'Only management and companies can import courses',
      })
    }

    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(executeImportRequestSchema, rawBody)
    const result = await executeCourseImportWithProvisioning(actor, input)
    setResponseStatus(event, 201)
    return result
  } catch (error) {
    handleApiError(error)
  }
})
