import { deleteTemplate } from '../../dao/templates.dao'
import { getSafeFilesDir, handleApiError, requireActor, requireRouteParam } from '../../utils/api'
import { removeStoredFiles } from '../../utils/file-storage'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const res = deleteTemplate(actor, id)
    if (res.storedFileNames?.length) removeStoredFiles(getSafeFilesDir(), res.storedFileNames)
    return { deleted: true, id: res.id }
  } catch (error) {
    handleApiError(error)
  }
})
