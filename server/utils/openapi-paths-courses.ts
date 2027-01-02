import {
  CALENDAR_EVENT_KINDS,
  CLIENT_BILLING_STATUSES,
  SUPPORTED_CURRENCIES,
} from '../../shared/schemas/common'
import * as oa from './openapi-schemas'
import type { JsonObj } from './openapi-schemas'
import { B, DATE, E, I, NS, S, intRange, obj, ok200, ok201, str } from './openapi-dsl'

const { ID_PARAM, arrOf, body, deletedIdSchema, op, q, ref } = oa

export function buildCourseAndSchedulePaths(): JsonObj {
  return {
    '/api/courses': {
      get: op('Courses', 'List role-scoped courses', {
        params: [
          q('status', E(oa.COURSE_STATUSES)),
          q('companyId', S),
          q('lecturerId', S),
          q('templateId', S),
          q('timeline', E(['current', 'upcoming', 'past'])),
          q('scope', E(['all', 'job_board', 'board', 'mine'])),
          q('search', S),
          q('fromDate', DATE),
          q('toDate', DATE),
          q('includeArchived', E(['true', 'false', '1', '0'])),
          q('archivedOnly', E(['true', 'false', '1', '0'])),
        ],
        ok: ok200('Courses', arrOf('CourseDto')),
        errs: [401],
      }),
      post: op('Courses', 'Create course (management or company)', {
        req: oa.courseCreateReq,
        ok: ok201('Created course', ref('CourseDto')),
        errs: [400, 401, 403, 409],
      }),
    },
    '/api/courses/{id}': {
      get: op('Courses', 'Get single role-scoped course', {
        params: [ID_PARAM],
        ok: ok200('Course', ref('CourseDto')),
        errs: [401, 403, 404],
      }),
      put: op('Courses', 'Update course or bulk publish draft courses (id="bulk")', {
        params: [ID_PARAM],
        req: body({ ids: { type: 'array', items: S, minItems: 1 } }, { optional: true }),
        ok: ok200('Updated course or bulk publish summary', {
          oneOf: [ref('CourseDto'), obj({ published: I, courses: arrOf('CourseDto') })],
        }),
        errs: [400, 401, 403, 404, 409],
      }),
      delete: op(
        'Courses',
        'Delete course or bulk delete courses (id="bulk", post-publish locked for company)',
        {
          params: [ID_PARAM],
          req: body({ ids: { type: 'array', items: S, minItems: 1 } }, { optional: true }),
          ok: ok200('Deleted'),
          errs: [400, 401, 403, 404, 409],
        },
      ),
    },
    '/api/courses/{id}/claim': {
      post: op('Courses', 'Claim instant-mode published course (atomic CAS lock)', {
        params: [ID_PARAM],
        req: body(
          { confirmTerms: { type: 'boolean', const: true } },
          { required: ['confirmTerms'] },
        ),
        ok: ok200('Assigned course', ref('CourseDto')),
        errs: [400, 401, 403, 404, 409],
      }),
    },
    '/api/courses/{id}/apply': {
      post: op('Courses', 'Apply with 1 click for apply-mode course (approved lecturer)', {
        params: [ID_PARAM],
        req: body({ note: { type: 'string', maxLength: 1000 }, withdraw: B }, { optional: true }),
        ok: ok200('Course with pending application', ref('CourseDto')),
        errs: [400, 401, 403, 404, 409],
      }),
    },
    '/api/courses/{id}/applicants': {
      post: op('Courses', 'Approve or reject a pending course applicant (management)', {
        params: [ID_PARAM],
        req: body(
          {
            lecturerId: S,
            decision: E(['approve', 'reject']),
            note: { type: 'string', maxLength: 500 },
          },
          { required: ['lecturerId', 'decision'] },
        ),
        ok: ok200('Updated course', ref('CourseDto')),
        errs: [400, 401, 403, 404, 409],
      }),
    },
    '/api/courses/{id}/substitute': {
      post: op('Courses', 'Assign substitute lecturer to sessions and split payouts (management)', {
        params: [ID_PARAM],
        req: body(
          {
            sessionIds: { type: 'array', items: S, minItems: 1 },
            substituteLecturerId: NS,
            splits: {
              type: 'array',
              items: obj({
                lecturerId: S,
                amountCents: intRange(0),
                days: intRange(0),
                note: S,
              }),
            },
          },
          { required: ['sessionIds', 'substituteLecturerId'] },
        ),
        ok: ok200('Updated course with split payouts', ref('CourseDto')),
        errs: [400, 401, 403, 404, 409],
      }),
    },
    '/api/courses/{id}/clone': {
      post: op('Courses', 'Duplicate course as new draft (management or owning company)', {
        params: [ID_PARAM],
        ok: ok201('Cloned draft course', ref('CourseDto')),
        errs: [401, 403, 404],
      }),
    },
    '/api/courses/{id}/archive': {
      post: op('Courses', 'Archive/restore course or record Storno billing mode (management)', {
        params: [ID_PARAM],
        req: body({
          archived: B,
          stornoMode: E(['billable', 'no_fee']),
          reason: { type: 'string', maxLength: 500 },
        }),
        ok: ok200('Updated course', ref('CourseDto')),
        errs: [400, 401, 403, 404],
      }),
    },
    '/api/courses/{id}/billing': {
      patch: op('Courses', '1-click client AR billing status toggle (management)', {
        params: [ID_PARAM],
        req: body(
          { clientBillingStatus: E(CLIENT_BILLING_STATUSES) },
          { required: ['clientBillingStatus'] },
        ),
        ok: ok200(
          'Updated client billing status',
          obj({
            id: S,
            courseCode: S,
            clientBillingStatus: E(CLIENT_BILLING_STATUSES),
            clientInvoicedAt: NS,
            clientPaidAt: NS,
          }),
        ),
        errs: [400, 401, 403, 404, 409],
      }),
    },
    '/api/courses/{id}/cancel': {
      post: op('Courses', 'Cancel assigned course (>= 14d notice)', {
        params: [ID_PARAM],
        req: body({ reason: S }, { optional: true }),
        ok: ok200('Re-published course', ref('CourseDto')),
        errs: [401, 403, 404, 409],
      }),
    },
    '/api/courses/{id}/complete': {
      post: op('Courses', 'Mark assigned course completed with optional delivery sign-off note', {
        params: [ID_PARAM],
        req: body({ deliveryNote: { type: 'string', maxLength: 2000 } }, { optional: true }),
        ok: ok200('Completed course', ref('CourseDto')),
        errs: [401, 403, 404, 409],
      }),
    },
    '/api/courses/{id}/reject-lecturer': {
      post: op('Courses', 'Unassign and optionally block lecturer', {
        params: [ID_PARAM],
        req: body({ reason: S, blockLecturer: B }),
        ok: ok200('Re-published course', ref('CourseDto')),
        errs: [401, 403, 404, 409],
      }),
    },
    '/api/courses/{id}/save-template': {
      post: op('Courses', 'Save course as template (preserves hidden management metadata)', {
        params: [ID_PARAM],
        ok: ok201('Created template'),
        errs: [401, 403, 404],
      }),
    },
    '/api/labels': {
      get: op('Labels', 'List visible course topic labels', {
        operationId: 'listLabels',
        ok: ok200('Course labels', arrOf('CourseLabelDto')),
        errs: [401],
      }),
      post: op('Labels', 'Create course topic label (management or company)', {
        operationId: 'createLabel',
        req: body(
          { name: str(1, 60), tone: E(oa.LUMINOVIA_TONES), companyId: NS },
          { required: ['name'] },
        ),
        ok: ok201('Created label', ref('CourseLabelDto')),
        errs: [400, 401, 403, 409],
      }),
    },
    '/api/labels/{id}': {
      delete: op('Labels', 'Delete course topic label (management or owning company)', {
        operationId: 'deleteLabel',
        params: [ID_PARAM],
        ok: ok200('Deleted label', deletedIdSchema),
        errs: [401, 403, 404],
      }),
    },
    '/api/templates': {
      get: op('Templates', 'List course templates', { ok: ok200('Templates'), errs: [401, 403] }),
      post: op('Templates', 'Create course template', {
        req: body({ currency: E(SUPPORTED_CURRENCIES) }, { optional: true }),
        ok: ok201('Created template'),
        errs: [400, 401, 403],
      }),
    },
    '/api/templates/{id}': {
      put: op('Templates', 'Update course template', {
        params: [ID_PARAM],
        req: body({}),
        ok: ok200('Updated template'),
        errs: [400, 401, 403, 404],
      }),
      delete: op('Templates', 'Delete course template', {
        params: [ID_PARAM],
        ok: ok200('Deleted'),
        errs: [401, 403, 404],
      }),
    },
    '/api/templates/{id}/publish': {
      post: op('Templates', 'Publish course from template', {
        params: [ID_PARAM],
        req: body(
          {
            status: E(['draft', 'published', 'assigned']),
            lecturerId: NS,
            sessions: { ...arrOf('CourseSession'), minItems: 1 },
          },
          { required: ['sessions'] },
        ),
        ok: ok201('Published course', ref('CourseDto')),
        errs: [400, 401, 403, 404, 409],
      }),
    },
    '/api/calendar/events': {
      get: op('Calendar', 'List personal and blackout calendar events for current user', {
        operationId: 'listCalendarEvents',
        params: [
          q('from', DATE),
          q('to', DATE),
          q('fromDate', DATE),
          q('toDate', DATE),
          q('kind', E(CALENDAR_EVENT_KINDS)),
        ],
        ok: ok200('Calendar events', arrOf('CalendarEventDto')),
        errs: [400, 401],
      }),
      post: op('Calendar', 'Create personal calendar event or blackout period', {
        operationId: 'createCalendarEvent',
        req: body(
          {
            title: str(1, 160),
            description: { type: 'string', maxLength: 2000 },
            startDate: DATE,
            endDate: DATE,
            startTime: S,
            endTime: S,
            tone: E(oa.LUMINOVIA_TONES),
            kind: E(CALENDAR_EVENT_KINDS),
          },
          { required: ['title', 'startDate', 'endDate'] },
        ),
        ok: ok201('Created calendar event', ref('CalendarEventDto')),
        errs: [400, 401],
      }),
    },
    '/api/calendar/events/{id}': {
      put: op('Calendar', 'Update own calendar or blackout event', {
        operationId: 'updateCalendarEvent',
        params: [ID_PARAM],
        req: body({
          title: str(1, 160),
          description: { type: 'string', maxLength: 2000 },
          startDate: DATE,
          endDate: DATE,
          startTime: S,
          endTime: S,
          tone: E(oa.LUMINOVIA_TONES),
          kind: E(CALENDAR_EVENT_KINDS),
        }),
        ok: ok200('Updated calendar event', ref('CalendarEventDto')),
        errs: [400, 401, 403, 404],
      }),
      delete: op('Calendar', 'Delete calendar event (owner or admin)', {
        operationId: 'deleteCalendarEvent',
        params: [ID_PARAM],
        ok: ok200('Deleted calendar event', deletedIdSchema),
        errs: [401, 403, 404],
      }),
    },
    '/api/calendar/ics': {
      get: op('Calendar', 'Download read-only ICS feed (cookie or ?token=)', {
        auth: [{ sessionCookie: [] }, { icsTokenQuery: [] }],
        params: [q('token', S)],
        ok: ok200('iCalendar feed'),
        errs: [401, 429],
      }),
    },
    '/api/calendar/ics-token': {
      post: op('Calendar', 'Rotate ICS feed token', {
        ok: ok200('New token', obj({ icsToken: S })),
        errs: [401],
      }),
    },
    '/api/change-requests': {
      get: op('Courses', 'List pending company change requests (change-requests.json)', {
        ok: ok200('Pending change requests', arrOf('ChangeRequestDto')),
        errs: [401],
      }),
      post: op('Courses', 'Submit a company change request for Management approval', {
        req: oa.refBody('CreateChangeRequestInput'),
        ok: ok201('Created change request', ref('ChangeRequestDto')),
        errs: [400, 401, 403, 404, 409],
      }),
    },
    '/api/change-requests/{id}/resolve': {
      post: op('Courses', 'Approve or reject a pending change request (management)', {
        params: [ID_PARAM],
        req: oa.refBody('ResolveChangeRequestInput'),
        ok: ok200(
          'Resolved and removed from pending queue',
          obj({
            resolved: B,
            id: S,
            decision: E(['approve', 'reject']),
            requestType: S,
          }),
        ),
        errs: [400, 401, 403, 404],
      }),
    },
    '/api/change-requests/{id}': {
      delete: op('Courses', 'Withdraw or dismiss a pending change request', {
        params: [ID_PARAM],
        ok: ok200('Deleted', deletedIdSchema),
        errs: [401, 403, 404],
      }),
    },
  }
}
