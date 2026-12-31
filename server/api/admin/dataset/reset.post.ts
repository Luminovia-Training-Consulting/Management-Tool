import { resetDatasetSchema } from '../../../../shared/schemas/settings'
import { resetPlatformDataset } from '../../../dao/settings.dao'
import {
  getSafeFilesDir,
  handleApiError,
  parseWithSchema,
  requireAdminActor,
} from '../../../utils/api'
import { clearFilesDirectory, removeStoredFiles } from '../../../utils/file-storage'
import { clearAllInviteTokens } from '../../../utils/invite-tokens'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(resetDatasetSchema, rawBody)
    const res = resetPlatformDataset(actor, input)
    clearAllInviteTokens()

    const filesDir = getSafeFilesDir()
    removeStoredFiles(filesDir, res.deletedFiles)
    clearFilesDirectory(filesDir)

    return { reset: true, deletedFiles: res.deletedFiles.length }
  } catch (error) {
    handleApiError(error)
  }
})
