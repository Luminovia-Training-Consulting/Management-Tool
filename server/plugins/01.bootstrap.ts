import {
  ensureDefaultAdminUser,
  ensureDefaultWikiArticles,
  syncDatabaseSchema,
  syncStorageDirectoryLayout,
} from '../dao/schema-sync.dao'
import { findUserForLogin } from '../dao/users.dao'

export default defineNitroPlugin(async () => {
  await syncDatabaseSchema()
  syncStorageDirectoryLayout()
  ensureDefaultWikiArticles()

  const defaultAdminEmail = (process.env.DEFAULT_ADMIN_EMAIL || 'info@luminovia.org')
    .trim()
    .toLowerCase()
  const defaultAdminName = (process.env.DEFAULT_ADMIN_NAME || 'Luminovia Administration').trim()
  const defaultAdminPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'Luminovia2027!'

  const existingAdmin = findUserForLogin(defaultAdminEmail)
  if (!existingAdmin) {
    // Hash outside any SQLite transaction (AGENTS.md invariant #3).
    const passwordHash = await Bun.password.hash(defaultAdminPassword, { algorithm: 'argon2id' })
    ensureDefaultAdminUser({ email: defaultAdminEmail, name: defaultAdminName, passwordHash })
  } else {
    const forceReset = process.env.FORCE_RESET_DEFAULT_ADMIN === 'true'
    if (forceReset || !existingAdmin.isActive || existingAdmin.role !== 'admin') {
      const passwordHash = forceReset
        ? await Bun.password.hash(defaultAdminPassword, { algorithm: 'argon2id' })
        : existingAdmin.passwordHash
      ensureDefaultAdminUser({
        email: defaultAdminEmail,
        name: defaultAdminName,
        passwordHash,
        updateExistingPassword: forceReset,
      })
    }
  }
})
