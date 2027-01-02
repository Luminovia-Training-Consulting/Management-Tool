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
    const safeId = res.deletedCompanyId.replaceAll(/[^a-zA-Z0-9_-]/g, '_')
    const companyDir = `companies/${safeId}`
    const hasPreservedInCompanyDir = res.preservedStoredNames.some((name) =>
      name.replaceAll('\\', '/').startsWith(`${companyDir}/`),
    )
    const extraDirs = hasPreservedInCompanyDir ? [] : [companyDir]
    for (const uid of res.deletedUserIds) {
      const safeUid = uid.replaceAll(/[^a-zA-Z0-9_-]/g, '_')
      extraDirs.push(`lecturers/${safeUid}`, `users/${safeUid}`)
    }
    removeStoredFiles(getSafeFilesDir(), res.storedFileNames, extraDirs)
    return { deleted: true, id: res.deletedCompanyId, deletedFiles: res.storedFileNames.length }
  } catch (error) {
    handleApiError(error)
  }
})
