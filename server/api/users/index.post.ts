import { createUserSchema } from '../../../shared/schemas/auth'
import { createUser } from '../../dao/users.dao'
import { handleApiError, parseWithSchema, requireAdminActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireAdminActor(event)
    const rawBody = await readBody(event).catch(() => undefined)
    const input = parseWithSchema(createUserSchema, rawBody)
    // Hash password outside SQLite transaction (AGENTS.md invariant #3).
    const passwordHash = await Bun.password.hash(input.password, { algorithm: 'argon2id' })
    const created = createUser(actor, input, passwordHash)
    setResponseStatus(event, 201)
    return created
  } catch (error) {
    handleApiError(error)
  }
})
