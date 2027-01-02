import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { eq, getTableName, inArray, is } from 'drizzle-orm'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { pushSQLiteSchema } from 'drizzle-kit/api'
import defaultWikiBundle from '../../shared/data/default-wiki.luminovia.v1.json'
import { nowUtcIso } from '../../shared/utils/dates'
import { getDb, getDbSchemaSyncAdapter } from '../db/client'
import type { AppDatabase, DatabaseHealth } from '../db/client'
import * as schema from '../db/schema'
import { files, users, wikiArticles } from '../db/schema'
import { getAuditStore, getRegisteredDbPath } from '../utils/audit-file'
import {
  buildCanonicalStoredPath,
  ensureCanonicalDataDirectories,
  relocateStoredFile,
  resolveFilesDir as resolveDefaultFilesDir,
} from '../utils/file-storage'
import { generateIcsToken, insertAuditLogInTx } from './audit.dao'
import type { DbOrTx } from './audit.dao'

const ACTIVE_TABLE_NAMES = new Set<string>(
  Object.values(schema as Record<string, unknown>)
    .filter((entry): entry is SQLiteTable => is(entry, SQLiteTable))
    .map((table) => getTableName(table)),
)

const DEFAULT_WIKI_ARTICLES = defaultWikiBundle.data as ReadonlyArray<{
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

let cachedFreshStatements: string[] | null = null

export function getDatabaseHealth(): DatabaseHealth {
  return getDb().readHealth()
}

export function closeDatabaseCleanly(): void {
  getDb().close()
}

export async function syncDatabaseSchema(
  dbInstance: AppDatabase = getDb().db,
): Promise<{ appliedStatements: number; droppedTables: string[] }> {
  const adapter = getDbSchemaSyncAdapter(dbInstance)
  const existingTables = adapter ? adapter.listUserTableNames() : []

  if (adapter && existingTables.length === 0 && cachedFreshStatements !== null) {
    adapter.applyStatements(cachedFreshStatements)
    return { appliedStatements: cachedFreshStatements.length, droppedTables: [] }
  }

  let preSyncBackup: string | null = null
  const ensurePreSyncBackup = () => {
    if (!adapter || existingTables.length === 0 || preSyncBackup !== null) return
    preSyncBackup = adapter.createPreSyncBackup()
  }

  const hasObsoleteTables = existingTables.some((name) => !ACTIVE_TABLE_NAMES.has(name))
  if (hasObsoleteTables) {
    ensurePreSyncBackup()
  }
  const droppedTables = adapter ? adapter.dropObsoleteTables(ACTIVE_TABLE_NAMES) : []

  let totalApplied = 0
  const maxPasses = existingTables.length > 0 ? 3 : 1

  for (let pass = 0; pass < maxPasses; pass++) {
    const plan = await pushSQLiteSchema(
      schema as Record<string, unknown>,
      dbInstance as unknown as Parameters<typeof pushSQLiteSchema>[1],
    )

    if (
      pass === 0 &&
      existingTables.length === 0 &&
      droppedTables.length === 0 &&
      plan.statementsToExecute.length > 0
    ) {
      cachedFreshStatements = [...plan.statementsToExecute]
    }

    if (plan.statementsToExecute.length === 0) {
      break
    }

    ensurePreSyncBackup()
    if (adapter) {
      adapter.applyStatements(plan.statementsToExecute)
    } else {
      await plan.apply()
    }
    totalApplied += plan.statementsToExecute.length
  }

  if ((totalApplied > 0 || droppedTables.length > 0) && existingTables.length > 0 && adapter) {
    try {
      adapter.compactDatabase()
    } catch (error) {
      console.warn('[schema-sync] Post-sync compactDatabase skipped:', error)
    }
  }
  if (preSyncBackup && adapter) {
    adapter.removePreSyncBackup(preSyncBackup)
  }

  return { appliedStatements: totalApplied, droppedTables }
}

export function syncStorageDirectoryLayout(
  filesDir?: string,
  db: AppDatabase = getDb().db,
): { relocatedFiles: number; updatedRecords: number; prunedDirs: number } {
  const effectiveFilesDir = filesDir ?? resolveDefaultFilesDir()
  const dbPath = getRegisteredDbPath(db)
  let prunedDirs =
    dbPath !== ':memory:' ? ensureCanonicalDataDirectories(dirname(dbPath), effectiveFilesDir) : 0

  const fileRows = db
    .select({
      id: files.id,
      ownerUserId: files.ownerUserId,
      companyId: files.companyId,
      category: files.category,
      storedName: files.storedName,
    })
    .from(files)
    .all()
  if (fileRows.length === 0) {
    return { relocatedFiles: 0, updatedRecords: 0, prunedDirs }
  }

  const ownerIds = [...new Set(fileRows.map((r) => r.ownerUserId))]
  const ownerMap = new Map(
    db
      .select({ id: users.id, role: users.role, isLecturer: users.isLecturer })
      .from(users)
      .where(inArray(users.id, ownerIds))
      .all()
      .map((u) => [u.id, u]),
  )

  const pending: Array<{ id: string; from: string; to: string }> = []
  for (const row of fileRows) {
    const owner = ownerMap.get(row.ownerUserId)
    const canonical = buildCanonicalStoredPath({
      ownerUserId: row.ownerUserId,
      isLecturerOwner:
        owner?.role === 'lecturer' ||
        owner?.role === 'senior_lecturer' ||
        Boolean(owner?.isLecturer),
      companyId: row.companyId,
      category: row.category,
      fileName: row.storedName,
    })
    if (canonical !== row.storedName) {
      pending.push({ id: row.id, from: row.storedName, to: canonical })
    }
  }

  if (pending.length === 0) {
    return { relocatedFiles: 0, updatedRecords: 0, prunedDirs }
  }

  // Move physical files outside SQLite transactions (AGENTS.md invariant #3).
  const relocated: typeof pending = []
  for (const item of pending) {
    if (relocateStoredFile(effectiveFilesDir, item.from, item.to)) {
      relocated.push(item)
    }
  }

  if (relocated.length > 0) {
    db.transaction(
      (tx) => {
        for (const item of relocated) {
          tx.update(files).set({ storedName: item.to }).where(eq(files.id, item.id)).run()
        }
      },
      { behavior: 'immediate' },
    )
    if (dbPath !== ':memory:') {
      prunedDirs += ensureCanonicalDataDirectories(dirname(dbPath), effectiveFilesDir)
    }
  }

  return { relocatedFiles: relocated.length, updatedRecords: relocated.length, prunedDirs }
}

export function ensureDefaultWikiArticlesInTx(tx: DbOrTx, nowIso = nowUtcIso()): number {
  const existingRows = tx
    .select({
      id: wikiArticles.id,
      slug: wikiArticles.slug,
      category: wikiArticles.category,
      tone: wikiArticles.tone,
      titleDe: wikiArticles.titleDe,
      titleEn: wikiArticles.titleEn,
      summaryDe: wikiArticles.summaryDe,
      summaryEn: wikiArticles.summaryEn,
      bodyDe: wikiArticles.bodyDe,
      bodyEn: wikiArticles.bodyEn,
      sortOrder: wikiArticles.sortOrder,
      updatedAt: wikiArticles.updatedAt,
    })
    .from(wikiArticles)
    .all()
  const existingBySlug = new Map(existingRows.map((r) => [r.slug, r]))
  const existingIds = new Set(existingRows.map((r) => r.id))
  const toInsert = DEFAULT_WIKI_ARTICLES.filter((article) => !existingBySlug.has(article.slug)).map(
    (article) => {
      const id = existingIds.has(article.id) ? randomUUID() : article.id
      existingIds.add(id)
      return { ...article, id, updatedAt: nowIso }
    },
  )
  if (toInsert.length > 0) {
    tx.insert(wikiArticles).values(toInsert).run()
  }
  let editedWikiIds: Set<string> | null = null
  let synced = 0
  for (const article of DEFAULT_WIKI_ARTICLES) {
    const existing = existingBySlug.get(article.slug)
    if (!existing) continue
    const changed =
      existing.category !== article.category ||
      existing.tone !== article.tone ||
      existing.titleDe !== article.titleDe ||
      existing.titleEn !== article.titleEn ||
      existing.summaryDe !== article.summaryDe ||
      existing.summaryEn !== article.summaryEn ||
      existing.bodyDe !== article.bodyDe ||
      existing.bodyEn !== article.bodyEn ||
      existing.sortOrder !== article.sortOrder
    if (!changed) continue
    editedWikiIds ??= new Set(
      getAuditStore(tx)
        .readEntries()
        .filter((entry) => entry.action === 'wiki.updated' && entry.entityType === 'wiki_article')
        .map((entry) => entry.entityId),
    )
    if (editedWikiIds.has(existing.id)) continue
    tx.update(wikiArticles)
      .set({
        category: article.category,
        tone: article.tone,
        titleDe: article.titleDe,
        titleEn: article.titleEn,
        summaryDe: article.summaryDe,
        summaryEn: article.summaryEn,
        bodyDe: article.bodyDe,
        bodyEn: article.bodyEn,
        sortOrder: article.sortOrder,
        updatedAt: nowIso,
      })
      .where(eq(wikiArticles.id, existing.id))
      .run()
    synced += 1
  }
  return toInsert.length + synced
}

export function ensureDefaultWikiArticles(db: AppDatabase = getDb().db): { inserted: number } {
  return db.transaction((tx) => ({ inserted: ensureDefaultWikiArticlesInTx(tx) }), {
    behavior: 'immediate',
  })
}

export function ensureDefaultAdminUser(
  input: {
    email: string
    name?: string
    passwordHash: string
    updateExistingPassword?: boolean
  },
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
            icsToken: generateIcsToken(),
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
