import { runMigrations } from '../dao/migrate.dao'

export default defineNitroPlugin(() => {
  runMigrations()
})
