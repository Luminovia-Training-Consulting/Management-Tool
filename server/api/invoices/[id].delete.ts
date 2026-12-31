import { deleteInvoice } from '../../dao/finance.dao'
import {
  getSafeFilesDir,
  handleApiError,
  requireAdminActor,
  requireRouteParam,
} from '../../utils/api'
import { removeStoredFiles } from '../../utils/file-storage'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const id = requireRouteParam(event, 'id')
    const res = deleteInvoice(actor, id)
    if (res.storedFileName) removeStoredFiles(getSafeFilesDir(), [res.storedFileName])
    return { deleted: true, id: res.id, deletedFile: res.storedFileName !== null }
  } catch (error) {
    handleApiError(error)
  }
})
