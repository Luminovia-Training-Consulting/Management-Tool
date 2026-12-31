import { updateFileMetadataSchema } from '../../../shared/schemas/files'
import { updateFileRecord } from '../../dao/files.dao'
import { handleApiError, parseWithSchema, requireActor, requireRouteParam } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateFileMetadataSchema, rawBody)
    return updateFileRecord(actor, id, input)
  } catch (error) {
    handleApiError(error)
  }
})
