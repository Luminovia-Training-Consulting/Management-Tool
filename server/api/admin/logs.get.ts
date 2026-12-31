import { z } from 'zod'
import { listAuditLogs } from '../../dao/audit.dao'
import { getJobCounts, listJobs } from '../../dao/users.dao'
import { handleApiError, parseWithSchema, requireManagementActor } from '../../utils/api'

const limitSchema = z.coerce.number().int().min(1).max(1000)

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const query = getQuery(event)
    const rawLimit = typeof query.limit === 'string' ? query.limit.trim() : ''
    const limit = rawLimit ? parseWithSchema(limitSchema, rawLimit) : 100

    return {
      logs: listAuditLogs(actor, limit),
      jobs: listJobs(limit),
      jobCounts: getJobCounts(),
    }
  } catch (error) {
    handleApiError(error)
  }
})
