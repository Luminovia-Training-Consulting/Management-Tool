import { SUPPORTED_CURRENCIES } from '../../shared/schemas/common'
import * as oa from './openapi-schemas'
import type { JsonObj } from './openapi-schemas'
import { B, E, EM, I, NDATE, NS, S, intRange, obj, ok200, ok201, str } from './openapi-dsl'

const { ID_PARAM, arrOf, body, deletedIdSchema, importEntityReq, importParseReq, op, q, ref } = oa

export function buildFinanceAndAdminPaths(): JsonObj {
  return {
    '/api/finance/summary': {
      get: op('Finance', 'Role-scoped finance KPIs, pipelines, and series', {
        params: [q('year', intRange(2000, 2100)), q('scope', E(['platform', 'personal']))],
        ok: ok200('Finance summary'),
        errs: [400, 401],
      }),
    },
    '/api/finance/rates': {
      get: op('Finance', 'Get RAM-cached EUR reference exchange rates (EUR/USD/AUD/CHF)', {
        params: [q('refresh', E(['1', 'true', '0', 'false']))],
        ok: ok200(
          'Exchange rates',
          obj({
            base: { type: 'string', const: 'EUR' },
            rates: { type: 'object', additionalProperties: { type: 'number' } },
            source: E(['live', 'fallback']),
            updatedAt: S,
          }),
        ),
        errs: [401],
      }),
    },
    '/api/invoices': {
      get: op('Invoices', 'List lecturer invoices (company forbidden)', {
        params: [q('scope', E(['platform', 'personal']))],
        ok: ok200('Invoices', arrOf('InvoiceDto')),
        errs: [401, 403],
      }),
      post: op('Invoices', 'Submit lecturer invoice (1 active invoice per course & lecturer)', {
        req: body(
          {
            invoiceNumber: S,
            courseId: NS,
            fileId: NS,
            currency: E(SUPPORTED_CURRENCIES),
            amountCents: intRange(1),
            dueDate: NDATE,
            notes: S,
          },
          { required: ['invoiceNumber', 'amountCents'] },
        ),
        ok: ok201('Created invoice', ref('InvoiceDto')),
        errs: [400, 401, 403, 409],
      }),
    },
    '/api/invoices/{id}': {
      put: op('Invoices', 'Update invoice fields (management)', {
        params: [ID_PARAM],
        req: body({
          invoiceNumber: str(1, 80),
          currency: E(SUPPORTED_CURRENCIES),
          amountCents: intRange(1, 500_000_000),
          courseId: NS,
          dueDate: NDATE,
          status: E(oa.INVOICE_STATUSES),
          notes: { type: 'string', maxLength: 1000 },
        }),
        ok: ok200('Updated invoice', ref('InvoiceDto')),
        errs: [400, 401, 403, 404, 409],
      }),
      delete: op('Invoices', 'Delete invoice and unreferenced PDF (admin)', {
        params: [ID_PARAM],
        ok: ok200('Deleted'),
        errs: [401, 403, 404],
      }),
    },
    '/api/invoices/{id}/pay': {
      post: op('Invoices', 'Mark invoice as paid (management)', {
        params: [ID_PARAM],
        req: body({ notes: S }, { optional: true }),
        ok: ok200('Paid invoice', ref('InvoiceDto')),
        errs: [401, 403, 404, 409],
      }),
    },
    '/api/invoices/{id}/status': {
      patch: op('Invoices', 'Update invoice status (open -> checked -> paid | rejected)', {
        params: [ID_PARAM],
        req: body({ status: E(oa.INVOICE_STATUSES), notes: S }, { required: ['status'] }),
        ok: ok200('Updated invoice', ref('InvoiceDto')),
        errs: [400, 401, 403, 404, 409],
      }),
    },
    '/api/ratings': {
      get: op('Ratings', 'List ratings (cross-tenant redaction)', {
        params: [q('lecturerId', S), q('scope', E(['all', 'received']))],
        ok: ok200('Ratings', arrOf('RatingDto')),
        errs: [401],
      }),
      post: op('Ratings', 'Create lecturer rating (management or company, self-rating forbidden)', {
        req: body(
          { lecturerId: S, courseId: NS, stars: intRange(1, 5), comment: S },
          { required: ['lecturerId', 'stars', 'comment'] },
        ),
        ok: ok201('Created rating', ref('RatingDto')),
        errs: [400, 401, 403],
      }),
    },
    '/api/ratings/{id}': {
      put: op('Ratings', 'Update rating (management or owning company)', {
        params: [ID_PARAM],
        req: body(
          { stars: intRange(1, 5), comment: str(1, 2000) },
          { required: ['stars', 'comment'] },
        ),
        ok: ok200('Updated rating', ref('RatingDto')),
        errs: [400, 401, 403, 404],
      }),
      delete: op('Ratings', 'Delete rating (admin or owning company)', {
        params: [ID_PARAM],
        ok: ok200('Deleted'),
        errs: [401, 403, 404],
      }),
    },
    '/api/support/tickets': {
      get: op('Support', 'List visible support tickets', {
        ok: ok200('Tickets', arrOf('SupportTicketDto')),
        errs: [401],
      }),
      post: op('Support', 'Create support ticket', {
        req: body(
          {
            subject: S,
            category: E(oa.TICKET_CATEGORIES),
            priority: E(oa.TICKET_PRIORITIES),
            body: S,
          },
          { required: ['subject', 'body'] },
        ),
        ok: ok201('Created ticket', ref('SupportTicketDto')),
        errs: [400, 401],
      }),
    },
    '/api/support/tickets/{id}': {
      get: op('Support', 'Get ticket with message thread', {
        params: [ID_PARAM],
        ok: ok200('Ticket detail', ref('SupportTicketDto')),
        errs: [401, 403, 404],
      }),
      patch: op('Support', 'Update ticket status, assignee, subject, category, or priority', {
        params: [ID_PARAM],
        req: body({
          status: E(oa.TICKET_STATUSES),
          subject: str(3, 200),
          category: E(oa.TICKET_CATEGORIES),
          priority: E(oa.TICKET_PRIORITIES),
          assignedToUserId: NS,
        }),
        ok: ok200('Updated ticket', ref('SupportTicketDto')),
        errs: [400, 401, 403, 404],
      }),
      delete: op('Support', 'Cascading delete ticket (admin)', {
        params: [ID_PARAM],
        ok: ok200('Deleted'),
        errs: [401, 403, 404],
      }),
    },
    '/api/support/tickets/{id}/messages': {
      post: op('Support', 'Reply to support ticket', {
        params: [ID_PARAM],
        req: body({ body: S }, { required: ['body'] }),
        ok: ok201('Updated ticket'),
        errs: [400, 401, 403, 404],
      }),
    },
    '/api/support/tickets/{id}/messages/{messageId}': {
      delete: op('Support', 'Delete ticket message (admin)', {
        params: [ID_PARAM, q('messageId', S, true, 'path')],
        ok: ok200('Updated ticket', ref('SupportTicketDto')),
        errs: [401, 403, 404],
      }),
    },
    '/api/wiki': {
      get: op('Wiki', 'List bilingual wiki articles', {
        params: [q('category', E(oa.WIKI_CATEGORIES))],
        ok: ok200('Wiki articles', arrOf('WikiArticleDto')),
        errs: [400, 401],
      }),
      post: op('Wiki', 'Create or upsert wiki article (management)', {
        req: oa.wikiUpsertReq,
        ok: ok201('Upserted article', ref('WikiArticleDto')),
        errs: [400, 401, 403],
      }),
    },
    '/api/wiki/{id}': {
      put: op('Wiki', 'Update wiki article (management)', {
        params: [ID_PARAM],
        req: body({}),
        ok: ok200('Updated article', ref('WikiArticleDto')),
        errs: [400, 401, 403, 404],
      }),
      delete: op('Wiki', 'Delete wiki article (admin)', {
        params: [ID_PARAM],
        ok: ok200('Deleted'),
        errs: [401, 403, 404],
      }),
    },
    '/api/export/accounting': {
      get: op('Import / Export', 'Download 1-click accounting ZIP (CSVs + invoice PDFs)', {
        params: [q('month', S)],
        ok: ok200('luminovia-accounting-YYYY-MM.zip'),
        errs: [401, 403],
      }),
    },
    '/api/export/{entity}': {
      get: op('Import / Export', 'Export luminovia.v1 JSON or ZIP', {
        params: [
          q('entity', E(oa.EXPORT_ENTITIES), true, 'path'),
          q('format', E(['json', 'zip'])),
          q('ids', S),
        ],
        ok: ok200('JSON envelope or ZIP archive'),
        errs: [400, 401, 403],
      }),
    },
    '/api/import/parse': {
      post: op('Import / Export', 'Parse and validate luminovia.v1 course ZIP/JSON', {
        req: importParseReq,
        ok: ok200('Candidates and parse errors'),
        errs: [400, 401, 403, 413],
      }),
    },
    '/api/import/execute': {
      post: op('Import / Export', 'Execute course/template imports', {
        req: body(
          {
            globalTargetMode: E(oa.IMPORT_TARGET_MODES),
            globalCompanyId: NS,
            globalLecturerId: NS,
            items: { type: 'array', items: { type: 'object' }, minItems: 1 },
          },
          { required: ['items'] },
        ),
        ok: ok201('Import result'),
        errs: [400, 401, 403, 409, 413],
      }),
    },
    '/api/import/entity': {
      post: op('Import / Export', 'Import universal luminovia.v1 JSON envelope', {
        req: importEntityReq,
        ok: ok201(
          'Imported counts',
          obj({
            entity: E(oa.UNIVERSAL_IMPORT_ENTITIES),
            importedCount: I,
            details: { type: 'object', additionalProperties: I },
          }),
        ),
        errs: [400, 401, 403, 413],
      }),
    },
    '/api/import/sample-zip': {
      get: op('Import / Export', 'Download 3-course sample ZIP', {
        ok: ok200('luminovia-sample-courses.zip'),
        errs: [401],
      }),
    },
    '/api/admin/settings': {
      get: op('Admin', 'Get platform settings (password masked)', {
        ok: ok200('Settings DTO', ref('SystemSettingsDto')),
        errs: [401, 403],
      }),
      put: op('Admin', 'Update SMTP, platform share, and onboarding settings (admin)', {
        req: body({
          smtpHost: { type: 'string', maxLength: 255 },
          smtpPort: intRange(1, 65535),
          smtpSecure: B,
          smtpUser: { type: 'string', maxLength: 255 },
          smtpPass: { type: 'string', maxLength: 500 },
          clearSmtpPass: B,
          smtpFrom: { type: 'string', maxLength: 255 },
          defaultLocale: E(['de', 'en']),
          defaultColorMode: E(['light', 'dark', 'system']),
          defaultOnboardingPassword: { type: 'string', maxLength: 200 },
          defaultPlatformShareBps: intRange(0, 10000),
        }),
        ok: ok200('Updated settings', ref('SystemSettingsDto')),
        errs: [400, 401, 403],
      }),
    },
    '/api/admin/settings/smtp-test': {
      post: op('Admin', 'Verify SMTP and send test email (admin)', {
        req: body({ to: EM }, { required: ['to'] }),
        ok: ok200('SMTP test result', obj({ ok: B, to: EM, message: S })),
        errs: [400, 401, 403, 502],
      }),
    },
    '/api/admin/dataset/reset': {
      post: op('Admin', 'Reset dataset (requires exact confirmation phrase, keeps admin)', {
        req: body(
          {
            confirmation: { type: 'string', description: 'Exact confirmation phrase' },
            keepWiki: B,
            keepSettings: B,
          },
          { required: ['confirmation'] },
        ),
        ok: ok200('Reset summary', obj({ reset: B, deletedFiles: I })),
        errs: [400, 401, 403],
      }),
    },
    '/api/admin/logs': {
      get: op('Admin', 'List audit logs and outbox jobs (management)', {
        params: [q('limit', intRange(1, 1000))],
        ok: ok200('Logs and jobs'),
        errs: [401, 403],
      }),
    },
    '/api/admin/jobs-flush': {
      post: op('Admin', 'Flush due outbox jobs (management)', {
        ok: ok200('Flush summary'),
        errs: [401, 403],
      }),
    },
    '/api/admin/jobs/{id}/retry': {
      post: op('Admin', 'Retry outbox job immediately (management)', {
        params: [ID_PARAM],
        ok: ok200('Re-queued job', ref('JobDto')),
        errs: [401, 403, 404, 409],
      }),
    },
    '/api/admin/jobs/{id}': {
      delete: op('Admin', 'Delete outbox job (admin)', {
        params: [ID_PARAM],
        ok: ok200('Deleted', deletedIdSchema),
        errs: [401, 403, 404],
      }),
    },
    '/api/notifications': {
      get: op('Notifications', 'List in-app notifications for the current user', {
        params: [
          q('unreadOnly', E(['true', 'false', '1', '0'])),
          q('category', E(oa.NOTIFICATION_CATEGORIES)),
          q('limit', intRange(1, 100)),
        ],
        ok: ok200(
          'Notification list and unread count',
          obj({ items: arrOf('NotificationDto'), unreadCount: I }),
        ),
        errs: [400, 401],
      }),
    },
    '/api/notifications/read-all': {
      post: op('Notifications', 'Mark all notifications as read for the current user', {
        ok: ok200('Update summary', obj({ updated: I })),
        errs: [401],
      }),
    },
    '/api/notifications/{id}': {
      patch: op('Notifications', 'Toggle read/unread state of a notification', {
        params: [ID_PARAM],
        req: body({ isRead: B }),
        ok: ok200('Updated notification', ref('NotificationDto')),
        errs: [400, 401, 404],
      }),
      delete: op(
        'Notifications',
        'Delete a single notification or clear all read notifications (id=clear-read)',
        {
          params: [ID_PARAM],
          ok: ok200('Deletion summary', { oneOf: [deletedIdSchema, obj({ deleted: I })] }),
          errs: [401, 404],
        },
      ),
    },
  }
}
