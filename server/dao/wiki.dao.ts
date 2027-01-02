import { randomUUID } from 'node:crypto'
import { and, asc, eq, ne } from 'drizzle-orm'
import { getDb } from '../db/client'
import type { AppDatabase } from '../db/client'
import { wikiArticles } from '../db/schema'
import type { WikiArticleRow } from '../db/schema'
import type { WikiArticleInput, WikiCategory } from '../../shared/schemas/support'
import { wikiCategoryTone } from '../../shared/schemas/common'
import type { LuminoviaTone } from '../../shared/schemas/common'
import { nowUtcIso } from '../../shared/utils/dates'
import { DaoError, insertAuditLogInTx, requireAdmin, requireManagement } from './audit.dao'
import type { SessionActor } from './audit.dao'

export interface WikiArticleDto {
  id: string
  slug: string
  category: WikiCategory
  tone: LuminoviaTone
  titleDe: string
  titleEn: string
  summaryDe: string
  summaryEn: string
  bodyDe: string
  bodyEn: string
  sortOrder: number
  updatedAt: string
}

function mapWikiDto(row: WikiArticleRow): WikiArticleDto {
  return {
    id: row.id,
    slug: row.slug,
    category: row.category,
    tone: row.tone,
    titleDe: row.titleDe,
    titleEn: row.titleEn,
    summaryDe: row.summaryDe,
    summaryEn: row.summaryEn,
    bodyDe: row.bodyDe,
    bodyEn: row.bodyEn,
    sortOrder: row.sortOrder,
    updatedAt: row.updatedAt,
  }
}

export function listWikiArticles(
  category?: WikiCategory,
  db: AppDatabase = getDb().db,
): WikiArticleDto[] {
  const baseQuery = db.select().from(wikiArticles)
  const rows = (category ? baseQuery.where(eq(wikiArticles.category, category)) : baseQuery)
    .orderBy(asc(wikiArticles.sortOrder), asc(wikiArticles.titleEn))
    .all()
  return rows.map(mapWikiDto)
}

export function getWikiArticleBySlug(slug: string, db: AppDatabase = getDb().db): WikiArticleDto {
  const row = db
    .select()
    .from(wikiArticles)
    .where(eq(wikiArticles.slug, slug.trim().toLowerCase()))
    .get()
  if (!row) {
    throw new DaoError(404, 'WIKI_NOT_FOUND', 'Wiki article not found')
  }
  return mapWikiDto(row)
}

export function upsertWikiArticle(
  actor: SessionActor,
  input: WikiArticleInput,
  targetId?: string,
  db: AppDatabase = getDb().db,
  options?: { createOnly?: boolean },
): WikiArticleDto {
  requireManagement(actor)

  return db.transaction(
    (tx) => {
      const slug = input.slug.trim().toLowerCase()
      const nowIso = nowUtcIso()
      const existing = targetId
        ? tx.select().from(wikiArticles).where(eq(wikiArticles.id, targetId)).get()
        : tx.select().from(wikiArticles).where(eq(wikiArticles.slug, slug)).get()

      if (targetId && !existing) {
        throw new DaoError(404, 'WIKI_NOT_FOUND', 'Wiki article not found')
      }
      if (!targetId && options?.createOnly && existing) {
        throw new DaoError(
          409,
          'WIKI_SLUG_CONFLICT',
          `A wiki article with slug "${slug}" already exists`,
        )
      }

      const values = {
        slug,
        category: input.category,
        tone: input.tone ?? wikiCategoryTone(input.category),
        titleDe: input.titleDe.trim(),
        titleEn: input.titleEn.trim(),
        summaryDe: input.summaryDe.trim(),
        summaryEn: input.summaryEn.trim(),
        bodyDe: input.bodyDe.trim(),
        bodyEn: input.bodyEn.trim(),
        sortOrder: input.sortOrder,
        updatedAt: nowIso,
      }

      if (existing) {
        if (targetId) {
          const slugCollision = tx
            .select({ id: wikiArticles.id })
            .from(wikiArticles)
            .where(and(eq(wikiArticles.slug, slug), ne(wikiArticles.id, targetId)))
            .get()
          if (slugCollision) {
            throw new DaoError(
              409,
              'WIKI_SLUG_CONFLICT',
              `A wiki article with slug "${slug}" already exists`,
            )
          }
        }
        const updated = tx
          .update(wikiArticles)
          .set(values)
          .where(eq(wikiArticles.id, existing.id))
          .returning()
          .get()
        if (!updated) throw new DaoError(500, 'WIKI_UPDATE_FAILED', 'Failed to update wiki article')

        insertAuditLogInTx(tx, {
          actor,
          action: 'wiki.updated',
          entityType: 'wiki_article',
          entityId: updated.id,
          summary: `Updated wiki article "${slug}"`,
          nowIso,
        })
        return mapWikiDto(updated)
      }

      const id = randomUUID()
      const created = tx
        .insert(wikiArticles)
        .values({ id, ...values })
        .returning()
        .get()
      if (!created) throw new DaoError(500, 'WIKI_CREATE_FAILED', 'Failed to create wiki article')

      insertAuditLogInTx(tx, {
        actor,
        action: 'wiki.created',
        entityType: 'wiki_article',
        entityId: id,
        summary: `Created wiki article "${slug}"`,
        nowIso,
      })
      return mapWikiDto(created)
    },
    { behavior: 'immediate' },
  )
}

export function deleteWikiArticle(
  actor: SessionActor,
  idOrSlug: string,
  db: AppDatabase = getDb().db,
): { deleted: true; id: string } {
  requireAdmin(actor)

  return db.transaction(
    (tx) => {
      const normalized = idOrSlug.trim().toLowerCase()
      const existing =
        tx.select().from(wikiArticles).where(eq(wikiArticles.id, idOrSlug)).get() ??
        tx.select().from(wikiArticles).where(eq(wikiArticles.slug, normalized)).get()
      if (!existing) throw new DaoError(404, 'WIKI_NOT_FOUND', 'Wiki article not found')

      tx.delete(wikiArticles).where(eq(wikiArticles.id, existing.id)).run()
      insertAuditLogInTx(tx, {
        actor,
        action: 'wiki.deleted',
        entityType: 'wiki_article',
        entityId: existing.id,
        summary: `Deleted wiki article "${existing.slug}"`,
      })
      return { deleted: true as const, id: existing.id }
    },
    { behavior: 'immediate' },
  )
}
