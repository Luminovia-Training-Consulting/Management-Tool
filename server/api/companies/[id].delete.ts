import { purgeChangeRequestsForScope } from '../../dao/change-requests.dao'
import { deleteCompanyCascading } from '../../dao/companies.dao'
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
    const res = deleteCompanyCascading(actor, id)
    purgeChangeRequestsForScope({ companyId: id })
    const safeId = res.deletedCompanyId.replaceAll(/[^a-zA-Z0-9_-]/g, '_')
    removeStoredFiles(getSafeFilesDir(), res.storedFileNames, [`companies/${safeId}`])
    return { deleted: true, id: res.deletedCompanyId, deletedFiles: res.storedFileNames.length }
  } catch (error) {
    handleApiError(error)
  }
})
