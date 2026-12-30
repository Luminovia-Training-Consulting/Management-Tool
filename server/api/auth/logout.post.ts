import { handleApiError } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    await clearUserSession(event)
    return { ok: true }
  } catch (error) {
    handleApiError(error)
  }
})
