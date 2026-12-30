import { syncDatabaseSchema } from '../dao/schema-sync.dao'
import {
  ensureDefaultAdminUser,
  ensureDefaultWikiArticles,
  isDatabaseEmpty,
  seedInitialDatabase,
} from '../dao/seed.dao'
import { findUserForLogin } from '../dao/users.dao'

export default defineNitroPlugin(async () => {
  await syncDatabaseSchema()

  if (process.env.SEED_DEMO_DATA !== 'false' && isDatabaseEmpty()) {
    const demoPassword = process.env.DEMO_PASSWORD || 'Luminovia2027!'
    // Hash outside any SQLite transaction (AGENTS.md invariant #3).
    const [admin, lecturer, lecturer2, company, company2] = await Promise.all([
      Bun.password.hash(demoPassword, { algorithm: 'argon2id' }),
      Bun.password.hash(demoPassword, { algorithm: 'argon2id' }),
      Bun.password.hash(demoPassword, { algorithm: 'argon2id' }),
      Bun.password.hash(demoPassword, { algorithm: 'argon2id' }),
      Bun.password.hash(demoPassword, { algorithm: 'argon2id' }),
    ])

    seedInitialDatabase({ admin, lecturer, lecturer2, company, company2 })
  }

  ensureDefaultWikiArticles()

  const defaultAdminEmail = (process.env.DEFAULT_ADMIN_EMAIL || 'info@luminovia.org')
    .trim()
    .toLowerCase()
  const defaultAdminName = (process.env.DEFAULT_ADMIN_NAME || 'Luminovia Administration').trim()
  const defaultAdminPassword =
    process.env.DEFAULT_ADMIN_PASSWORD || process.env.DEMO_PASSWORD || 'Luminovia2027!'

  const existingAdmin = findUserForLogin(defaultAdminEmail)
  if (!existingAdmin) {
    const passwordHash = await Bun.password.hash(defaultAdminPassword, { algorithm: 'argon2id' })
    ensureDefaultAdminUser({ email: defaultAdminEmail, name: defaultAdminName, passwordHash })
  } else {
    const matches = await Bun.password.verify(defaultAdminPassword, existingAdmin.passwordHash)
    if (!matches || !existingAdmin.isActive || existingAdmin.role !== 'admin') {
      const passwordHash = matches
        ? existingAdmin.passwordHash
        : await Bun.password.hash(defaultAdminPassword, { algorithm: 'argon2id' })
      ensureDefaultAdminUser({
        email: defaultAdminEmail,
        name: defaultAdminName,
        passwordHash,
        updateExistingPassword: !matches,
      })
    }
  }
})
