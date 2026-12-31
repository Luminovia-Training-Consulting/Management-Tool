import { handleApiError, requireManagementActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    await requireManagementActor(event)
    return await runTask('jobs:flush')
  } catch (error) {
    handleApiError(error)
  }
})
