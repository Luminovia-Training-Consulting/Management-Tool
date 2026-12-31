import { purgeChangeRequestsForScope } from '../../dao/change-requests.dao'
import { deleteCourse } from '../../dao/courses.dao'
import { getSafeFilesDir, handleApiError, requireActor, requireRouteParam } from '../../utils/api'
import { removeStoredFiles } from '../../utils/file-storage'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const res = deleteCourse(actor, id)
    purgeChangeRequestsForScope({ courseId: id })
    removeStoredFiles(getSafeFilesDir(), res.storedFileNames)
    return { deleted: true, id: res.id, deletedFiles: res.storedFileNames.length }
  } catch (error) {
    handleApiError(error)
  }
})
