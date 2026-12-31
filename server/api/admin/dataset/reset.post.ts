import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { resetDatasetSchema } from '../../../../shared/schemas/settings'
import { resetPlatformDataset } from '../../../dao/settings.dao'
import {
  assertPathInsideDir,
  getSafeFilesDir,
  handleApiError,
  parseWithSchema,
  requireAdminActor,
} from '../../../utils/api'
import { clearAllInviteTokens } from '../../../utils/invite-tokens'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(resetDatasetSchema, rawBody)
    const res = resetPlatformDataset(actor, input)
    clearAllInviteTokens()

    const filesDir = getSafeFilesDir()
    for (const storedName of res.deletedFiles) {
      try {
        const fullPath = assertPathInsideDir(filesDir, join(filesDir, storedName))
        if (existsSync(fullPath)) unlinkSync(fullPath)
      } catch {
        // Ignore individual disk cleanup errors after committed DB reset.
      }
    }

    return { reset: true, deletedFiles: res.deletedFiles.length }
  } catch (error) {
    handleApiError(error)
  }
})
