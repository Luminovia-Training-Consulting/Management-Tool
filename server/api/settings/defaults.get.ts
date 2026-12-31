import { getPublicPlatformDefaults } from '../../dao/settings.dao'
import { handleApiError } from '../../utils/api'

export default defineEventHandler(() => {
  try {
    return getPublicPlatformDefaults()
  } catch (error) {
    handleApiError(error)
  }
})
