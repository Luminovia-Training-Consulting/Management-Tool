import { runMigrations } from '../dao/migrate.dao'
import { isDatabaseEmpty, seedInitialDatabase } from '../dao/seed.dao'

export default defineNitroPlugin(async () => {
  runMigrations()

  if (isDatabaseEmpty()) {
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
})
