import { z } from 'zod'
import { courseStatusSchema, isManagementRole, isoDateSchema } from '../../../shared/schemas/common'
import { listCourses } from '../../dao/courses.dao'
import type { CourseFilters } from '../../dao/courses.dao'
import { handleApiError, parseWithSchema, queryStringParam, requireActor } from '../../utils/api'

const timelineSchema = z.enum(['current', 'upcoming', 'past'])
const scopeSchema = z.enum(['all', 'job_board', 'mine', 'board'])

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const query = getQuery(event)
    const filters: CourseFilters = {}

    const rawScope = queryStringParam(query.scope)
    if (rawScope) {
      const parsedScope = parseWithSchema(scopeSchema, rawScope)
      filters.scope = parsedScope === 'board' ? 'job_board' : parsedScope
    }

    const rawStatus = queryStringParam(query.status)
    if (rawStatus) {
      filters.status = parseWithSchema(courseStatusSchema, rawStatus)
    }

    const companyId = queryStringParam(query.companyId)
    if (companyId) filters.companyId = companyId

    const lecturerId = queryStringParam(query.lecturerId)
    if (lecturerId) filters.lecturerId = lecturerId

    const rawTimeline = queryStringParam(query.timeline)
    if (rawTimeline) {
      filters.timeline = parseWithSchema(timelineSchema, rawTimeline)
    }

    const search = queryStringParam(query.search)
    if (search) filters.search = search

    const rawFromDate = queryStringParam(query.fromDate)
    if (rawFromDate) {
      filters.fromDate = parseWithSchema(isoDateSchema, rawFromDate)
    }

    const rawToDate = queryStringParam(query.toDate)
    if (rawToDate) {
      filters.toDate = parseWithSchema(isoDateSchema, rawToDate)
    }

    if (isManagementRole(actor.role)) {
      const rawInclude = queryStringParam(query.includeArchived)
      if (rawInclude === 'true' || rawInclude === '1') filters.includeArchived = true
      const rawArchivedOnly = queryStringParam(query.archivedOnly)
      if (rawArchivedOnly === 'true' || rawArchivedOnly === '1') filters.archivedOnly = true
    }

    return listCourses(actor, filters)
  } catch (error) {
    handleApiError(error)
  }
})
