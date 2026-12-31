import { fileCategorySchema } from '../../../shared/schemas/common'
import { listFiles } from '../../dao/files.dao'
import type { FileFilters } from '../../dao/files.dao'
import { handleApiError, parseWithSchema, requireActor } from '../../utils/api'

function queryStringParam(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed ? trimmed : undefined
}

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const query = getQuery(event)
    const filters: FileFilters = {}

    const rawCategory = queryStringParam(query.category)
    if (rawCategory) {
      filters.category = parseWithSchema(fileCategorySchema, rawCategory)
    }

    const ownerUserId = queryStringParam(query.ownerUserId)
    if (ownerUserId) filters.ownerUserId = ownerUserId

    const courseId = queryStringParam(query.courseId)
    if (courseId) filters.courseId = courseId

    const templateId = queryStringParam(query.templateId)
    if (templateId) filters.templateId = templateId

    const sameCourseForId = queryStringParam(query.sameCourseForId)
    if (sameCourseForId) filters.sameCourseForId = sameCourseForId

    return listFiles(actor, filters)
  } catch (error) {
    handleApiError(error)
  }
})
