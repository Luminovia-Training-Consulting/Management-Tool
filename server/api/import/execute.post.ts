import { isManagementRole } from '../../../shared/schemas/common'
import { executeImportRequestSchema } from '../../../shared/schemas/import-export'
import { executeCourseImportWithProvisioning } from '../../dao/course-import.dao'
import { handleApiError, parseWithSchema, readBoundedRawBody, requireActor } from '../../utils/api'

const MAX_EXECUTE_BYTES = 20 * 1024 * 1024

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    if (!isManagementRole(actor.role) && actor.role !== 'company') {
      throw createError({
        statusCode: 403,
        statusMessage: 'Only management and companies can import courses',
      })
    }

    const rawBytes = await readBoundedRawBody(event, MAX_EXECUTE_BYTES)
    let rawBody: unknown
    try {
      rawBody = JSON.parse(rawBytes.toString('utf8').replace(/^\uFEFF/, ''))
    } catch {
      rawBody = undefined
    }
    const input = parseWithSchema(executeImportRequestSchema, rawBody)
    const result = await executeCourseImportWithProvisioning(actor, input)
    setResponseStatus(event, 201)
    return result
  } catch (error) {
    handleApiError(error)
  }
})
