import { bulkDeleteCoursesSchema } from '../../../shared/schemas/courses'
import { deleteCourse, deleteCoursesBulk } from '../../dao/courses.dao'
import {
  getSafeFilesDir,
  handleApiError,
  parseWithSchema,
  requireActor,
  requireRouteParam,
} from '../../utils/api'
import { removeStoredFiles } from '../../utils/file-storage'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    if (id === 'bulk') {
      const rawBody = await readBody(event).catch(() => undefined)
      const input = parseWithSchema(bulkDeleteCoursesSchema, rawBody)
      const res = deleteCoursesBulk(actor, input.ids)
      removeStoredFiles(getSafeFilesDir(), res.storedFileNames)
      return {
        deleted: true,
        count: res.count,
        ids: res.ids,
        deletedFiles: res.storedFileNames.length,
      }
    }
    const res = deleteCourse(actor, id)
    removeStoredFiles(getSafeFilesDir(), res.storedFileNames)
    return { deleted: true, id: res.id, deletedFiles: res.storedFileNames.length }
  } catch (error) {
    handleApiError(error)
  }
})
