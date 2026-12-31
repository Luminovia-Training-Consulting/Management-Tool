import { updateUserByAdmin } from '../../dao/users.dao'
import { updateAdminUserSchema } from '../../../shared/schemas/auth'
import {
  handleApiError,
  parseWithSchema,
  requireManagementActor,
  requireRouteParam,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const id = requireRouteParam(event, 'id')
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(updateAdminUserSchema, rawBody)
    const passwordHash = input.password
      ? await Bun.password.hash(input.password, { algorithm: 'argon2id' })
      : undefined
    return updateUserByAdmin(actor, id, input, passwordHash)
  } catch (error) {
    handleApiError(error)
  }
})
