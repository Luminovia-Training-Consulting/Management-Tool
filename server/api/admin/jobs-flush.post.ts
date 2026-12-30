import { handleApiError, requireAdminActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    await requireAdminActor(event)
    return await runTask('jobs:flush')
  } catch (error) {
    handleApiError(error)
  }
})
