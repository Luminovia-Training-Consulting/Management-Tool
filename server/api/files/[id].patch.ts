import { updateFileMetadataSchema } from '../../../shared/schemas/settings'
import { updateFileRecord } from '../../dao/files.dao'
import {
  getSafeFilesDir,
  handleApiError,
  parseWithSchema,
  requireActor,
  requireRouteParam,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateFileMetadataSchema, rawBody)
    return updateFileRecord(actor, id, input, undefined, getSafeFilesDir())
  } catch (error) {
    handleApiError(error)
  }
})
