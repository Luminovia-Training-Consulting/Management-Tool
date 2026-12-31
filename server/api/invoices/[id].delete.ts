import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { deleteInvoice } from '../../dao/finance.dao'
import {
  assertPathInsideDir,
  getSafeFilesDir,
  handleApiError,
  requireAdminActor,
  requireRouteParam,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const id = requireRouteParam(event, 'id')
    const res = deleteInvoice(actor, id)
    if (res.storedFileName) {
      try {
        const filesDir = getSafeFilesDir()
        const fullPath = assertPathInsideDir(filesDir, join(filesDir, res.storedFileName))
        if (existsSync(fullPath)) unlinkSync(fullPath)
      } catch {
        // Ignore disk cleanup errors after committed DB delete.
      }
    }
    return { deleted: true, id: res.id, deletedFile: res.storedFileName !== null }
  } catch (error) {
    handleApiError(error)
  }
})
