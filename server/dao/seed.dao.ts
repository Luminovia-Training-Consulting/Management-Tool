import { randomUUID } from 'node:crypto'
import { count, eq } from 'drizzle-orm'
import defaultWikiBundle from '../../shared/data/default-wiki.luminovia.v1.json'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { users, wikiArticles } from '../db/schema'
import { nowUtcIso } from '../../shared/utils/dates'
import { insertAuditLogInTx } from './audit.dao'
import type { DbOrTx } from './audit.dao'

export interface EnsureDefaultAdminInput {
  email: string
  name?: string
  passwordHash: string
  updateExistingPassword?: boolean
}

export function isDatabaseEmpty(db: AppDatabase = getDb().db): boolean {
  const row = db.select({ count: count() }).from(users).get()
  return Number(row?.count ?? 0) === 0
}

function makeIcsToken(): string {
  return randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '').slice(0, 8)
}

export const DEFAULT_WIKI_ARTICLES = defaultWikiBundle.data as ReadonlyArray<{
  id: string
  slug: string
  category: 'workflow' | 'lecturers' | 'companies' | 'billing' | 'import_export'
  tone: 'blue' | 'sky' | 'mint' | 'yellow' | 'peach' | 'lilac' | 'pink' | 'slate'
  titleDe: string
  titleEn: string
  summaryDe: string
  summaryEn: string
  bodyDe: string
  bodyEn: string
  sortOrder: number
}>

export function ensureDefaultWikiArticlesInTx(tx: DbOrTx, nowIso = nowUtcIso()): number {
  let inserted = 0
  for (const article of DEFAULT_WIKI_ARTICLES) {
    const existing = tx
      .select({ id: wikiArticles.id })
      .from(wikiArticles)
      .where(eq(wikiArticles.slug, article.slug))
      .get()
    if (!existing) {
      const idTaken = tx
        .select({ id: wikiArticles.id })
        .from(wikiArticles)
        .where(eq(wikiArticles.id, article.id))
        .get()
      tx.insert(wikiArticles)
        .values({
          ...article,
          id: idTaken ? randomUUID() : article.id,
          updatedAt: nowIso,
        })
        .run()
      inserted += 1
    }
  }
  return inserted
}

export function ensureDefaultWikiArticles(db: AppDatabase = getDb().db): { inserted: number } {
  return db.transaction((tx) => ({ inserted: ensureDefaultWikiArticlesInTx(tx) }), {
    behavior: 'immediate',
  })
}

export function ensureDefaultAdminUser(
  input: EnsureDefaultAdminInput,
  db: AppDatabase = getDb().db,
): { created: boolean; updated: boolean; userId: string } {
  const email = input.email.trim().toLowerCase()
  const name = (input.name ?? 'Luminovia Administration').trim() || 'Luminovia Administration'

  return db.transaction(
    (tx) => {
      const nowIso = nowUtcIso()
      const existing = tx.query.users.findFirst({ where: eq(users.email, email) }).sync()

      if (!existing) {
        const preferredIdTaken = tx.query.users
          .findFirst({ where: eq(users.id, 'usr-admin-default'), columns: { id: true } })
          .sync()
        const userId = preferredIdTaken ? randomUUID() : 'usr-admin-default'
        tx.insert(users)
          .values({
            id: userId,
            email,
            name,
            role: 'admin',
            companyId: null,
            passwordHash: input.passwordHash,
            isActive: true,
            sessionVersion: 1,
            icsToken: makeIcsToken(),
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run()

        insertAuditLogInTx(tx, {
          actor: { id: userId, email, role: 'admin' },
          action: 'system.default_admin_created',
          entityType: 'user',
          entityId: userId,
          summary: `Ensured default admin account ${email}`,
          details: { email },
          nowIso,
        })

        return { created: true, updated: false, userId }
      }

      const needsUpdate =
        existing.role !== 'admin' || !existing.isActive || Boolean(input.updateExistingPassword)

      if (needsUpdate) {
        const nextPasswordHash = input.updateExistingPassword
          ? input.passwordHash
          : existing.passwordHash
        const nextSessionVersion = input.updateExistingPassword
          ? existing.sessionVersion + 1
          : existing.sessionVersion
        tx.update(users)
          .set({
            role: 'admin',
            isActive: true,
            companyId: null,
            passwordHash: nextPasswordHash,
            sessionVersion: nextSessionVersion,
            updatedAt: nowIso,
          })
          .where(eq(users.id, existing.id))
          .run()
        return { created: false, updated: true, userId: existing.id }
      }

      return { created: false, updated: false, userId: existing.id }
    },
    { behavior: 'immediate' },
  )
}
