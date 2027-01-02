import * as oa from './openapi-schemas'
import type { JsonObj } from './openapi-schemas'
import { B, DT, E, EM, I, NS, S, intRange, obj, ok200, ok201, str } from './openapi-dsl'
import { buildCourseAndSchedulePaths } from './openapi-paths-courses'
import { buildFinanceAndAdminPaths } from './openapi-paths-admin'

const { ID_PARAM, arrOf, body, fileUploadReq, op, q, ref, statusPatchBody } = oa

export function buildOpenApiSpec(): JsonObj {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Luminovia CMS API',
      version: '2027.6.0',
      description:
        'Role-aware REST API for Luminovia Training & Consulting covering courses, instant/apply claims, skill matching, session substitution & split payouts, two-sided finance (AR + AP) with EUR/USD/AUD/CHF multi-currency rates, monthly accounting ZIP+CSV exports, personal & blackout .ics calendars, materials, support, bilingual wiki, settings, and luminovia.v1 import/export. All state-changing browser requests enforce same-origin CSRF protection and sensitive endpoints apply IP/account rate limiting. All monetary values are integer cents; calendar dates use YYYY-MM-DD in Europe/Berlin; timestamps use UTC ISO-8601.',
    },
    servers: [{ url: '/', description: 'Current Luminovia server origin' }],
    tags: oa.OPENAPI_TAGS,
    components: { securitySchemes: oa.OPENAPI_SECURITY_SCHEMES, schemas: oa.OPENAPI_SCHEMAS },
    paths: {
      '/api/health': {
        get: op('System', 'SQLite WAL/FK health check', {
          auth: false,
          ok: ok200(
            'Healthy status',
            obj({
              ok: B,
              version: S,
              database: obj({ journalMode: S, foreignKeys: I }),
              timezone: { type: 'string', const: 'Europe/Berlin' },
              timestamp: DT,
            }),
          ),
          errs: [503],
        }),
      },
      '/api/openapi.json': {
        get: op('System', 'OpenAPI 3.1.0 JSON spec', {
          auth: false,
          ok: ok200('OpenAPI document', { type: 'object' }),
        }),
      },
      '/api/settings/defaults': {
        get: op('System', 'Public default locale and color mode', {
          auth: false,
          ok: ok200('Public defaults', ref('PublicPlatformDefaultsDto')),
        }),
      },
      '/api/auth/login': {
        post: op('Auth', 'Authenticate and issue session cookie', {
          auth: false,
          req: body(
            { email: EM, password: S, rememberMe: { type: 'boolean', default: true } },
            { required: ['email', 'password'] },
          ),
          ok: ok200('Authenticated session'),
          errs: [400, 401, 403, 429],
        }),
      },
      '/api/auth/logout': {
        post: op('Auth', 'Clear session cookie', { auth: false, ok: ok200('Logged out') }),
      },
      '/api/auth/activate': {
        get: op('Auth', 'Validate RAM invite token', {
          auth: false,
          params: [q('token', S, true)],
          ok: ok200('Valid invite', obj({ valid: B, user: { type: 'object' }, expiresAt: DT })),
          errs: [410, 429],
        }),
        post: op('Auth', 'Consume RAM invite token and set password', {
          auth: false,
          req: body(
            { token: str(16, 256), password: str(8, 200), name: str(2, 120) },
            { required: ['token', 'password'] },
          ),
          ok: ok200('Activated user & session', obj({ ok: B, user: ref('SafeUserDto') })),
          errs: [400, 403, 404, 410, 429],
        }),
      },
      '/api/profile': {
        get: op('Profile', 'Get current user profile and files', {
          ok: ok200('Profile payload'),
          errs: [401],
        }),
        put: op('Profile', 'Update current user profile', {
          req: body({
            name: S,
            bio: S,
            userName: S,
            userBio: S,
            headline: S,
            qualificationsText: S,
            skills: { type: 'array', items: S },
            phone: S,
            city: S,
            website: S,
            description: S,
          }),
          ok: ok200('Updated profile'),
          errs: [400, 401, 403],
        }),
      },
      '/api/profile/password': {
        post: op('Profile', 'Change own password and bump sessionVersion', {
          req: body(
            { currentPassword: str(1, 200), newPassword: str(8, 200) },
            { required: ['currentPassword', 'newPassword'] },
          ),
          ok: ok200('Password updated', obj({ ok: B, sessionVersion: I })),
          errs: [400, 401, 404],
        }),
      },
      '/api/users': {
        get: op('Users', 'List all users (management)', {
          ok: ok200('Users', arrOf('SafeUserDto')),
          errs: [401, 403],
        }),
        post: op('Users', 'Create user with password or RAM invite (management)', {
          req: oa.userCreateReq,
          ok: ok201('Created user', {
            allOf: [
              ref('SafeUserDto'),
              obj({ inviteUrl: { type: 'string', format: 'uri' }, inviteExpiresAt: DT }),
            ],
          }),
          errs: [400, 401, 403, 409],
        }),
      },
      '/api/users/{id}': {
        put: op('Users', 'Update user profile, role, dual-role flags, or password (management)', {
          params: [ID_PARAM],
          req: body({
            email: EM,
            name: S,
            role: E(oa.USER_ROLES),
            companyId: NS,
            isLecturer: B,
            canBookCourses: B,
            bio: S,
            password: str(8, 200),
          }),
          ok: ok200('Updated user', ref('SafeUserDto')),
          errs: [400, 401, 403, 404, 409],
        }),
        delete: op('Users', 'Cascading delete user and files (admin)', {
          params: [ID_PARAM],
          ok: ok200('Deleted'),
          errs: [401, 403, 404, 409],
        }),
      },
      '/api/users/{id}/status': {
        patch: op('Users', 'Lock/unlock user and revoke sessions (management)', {
          params: [ID_PARAM],
          req: statusPatchBody,
          ok: ok200('Updated status', ref('SafeUserDto')),
          errs: [400, 401, 403, 404, 409],
        }),
      },
      '/api/users/{id}/invite': {
        post: op('Users', 'Issue 72h RAM invite link & enqueue email (management)', {
          params: [ID_PARAM],
          ok: ok200('Invite URL', ref('InviteResponseDto')),
          errs: [401, 403, 404],
        }),
      },
      '/api/companies': {
        get: op('Companies', 'List visible companies', {
          ok: ok200('Companies', arrOf('CompanyDto')),
          errs: [401],
        }),
        post: op('Companies', 'Create client company (management)', {
          req: body(
            {
              code: S,
              name: S,
              labelTone: E(oa.LUMINOVIA_TONES),
              contactPerson: S,
              contactEmail: EM,
              phone: S,
              website: NS,
              address: NS,
              description: S,
              defaultHasCredentials: B,
            },
            { required: ['code', 'name', 'contactPerson', 'contactEmail'] },
          ),
          ok: ok201('Created company', ref('CompanyDto')),
          errs: [400, 401, 403, 409],
        }),
      },
      '/api/companies/{id}': {
        put: op('Companies', 'Update company metadata', {
          params: [ID_PARAM],
          req: body({}),
          ok: ok200('Updated company', ref('CompanyDto')),
          errs: [400, 401, 403, 404, 409],
        }),
        delete: op('Companies', 'Cascading delete company (admin)', {
          params: [ID_PARAM],
          ok: ok200('Deleted'),
          errs: [401, 403, 404],
        }),
      },
      '/api/companies/{id}/status': {
        patch: op('Companies', 'Lock/unlock company and revoke sessions (management)', {
          params: [ID_PARAM],
          req: statusPatchBody,
          ok: ok200('Updated company', ref('CompanyDto')),
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/companies/{id}/blocks': {
        get: op('Companies', 'List blocked lecturers', {
          params: [ID_PARAM],
          ok: ok200('Block list'),
          errs: [401, 403],
        }),
        post: op('Companies', 'Block lecturer for company', {
          params: [ID_PARAM],
          req: body({ lecturerId: S, reason: S }, { required: ['lecturerId'] }),
          ok: ok201('Blocked'),
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/companies/{id}/blocks/{lecturerId}': {
        delete: op('Companies', 'Unblock lecturer for company', {
          params: [ID_PARAM, q('lecturerId', S, true, 'path')],
          ok: ok200('Unblocked'),
          errs: [401, 403],
        }),
      },
      '/api/lecturers': {
        get: op('Lecturers', 'List lecturers (payout stripped for company)', {
          ok: ok200('Lecturers'),
          errs: [401],
        }),
      },
      '/api/lecturers/{id}': {
        get: op('Lecturers', 'Get lecturer detail, files, and ratings', {
          params: [ID_PARAM],
          ok: ok200('Lecturer detail'),
          errs: [401, 403, 404],
        }),
        put: op('Lecturers', 'Update lecturer profile and booking approval (management)', {
          params: [ID_PARAM],
          req: body({
            name: S,
            headline: S,
            bio: S,
            qualificationsText: S,
            skills: { type: 'array', items: S },
            phone: S,
            city: S,
            website: S,
            canBookCourses: B,
          }),
          ok: ok200('Updated lecturer'),
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/lecturers/{id}/payout': {
        put: op('Lecturers', 'Update lecturer payout rule and booking approval (management)', {
          params: [ID_PARAM],
          req: body(
            { payoutMode: E(oa.PAYOUT_MODES), payoutValue: intRange(0), canBookCourses: B },
            { required: ['payoutMode', 'payoutValue'] },
          ),
          ok: ok200('Updated payout'),
          errs: [400, 401, 403, 404],
        }),
      },
      '/api/files': {
        get: op('Files', 'List visible files', {
          params: [
            q('category', E(oa.FILE_CATEGORIES)),
            q('courseId', S),
            q('templateId', S),
            q('sameCourseForId', S),
            q('ownerUserId', S),
          ],
          ok: ok200('Files', arrOf('FileDto')),
          errs: [401, 403, 404],
        }),
      },
      '/api/files/upload': {
        post: op('Files', 'Upload CV, qualification, invoice, avatar, or material', {
          req: fileUploadReq,
          ok: ok201('Uploaded file', ref('FileDto')),
          errs: [400, 401, 403, 413],
        }),
      },
      '/api/files/{id}': {
        get: op('Files', 'Download or inline-preview file', {
          params: [ID_PARAM, q('inline', E(['0', '1', 'true', 'false']))],
          ok: ok200('Binary content'),
          extraResponses: {
            '206': { description: 'Partial binary content (HTTP Range)' },
          },
          errs: [401, 403, 404, 416],
        }),
        patch: op('Files', 'Update file label, category, or courseId', {
          params: [ID_PARAM],
          req: body({
            label: { type: 'string', maxLength: 160 },
            category: E(oa.EDITABLE_FILE_CATEGORIES),
            courseId: NS,
          }),
          ok: ok200('Updated file', ref('FileDto')),
          errs: [400, 401, 403, 404],
        }),
        delete: op('Files', 'Delete file', {
          params: [ID_PARAM],
          ok: ok200('Deleted'),
          errs: [401, 403, 404, 409],
        }),
      },
      ...buildCourseAndSchedulePaths(),
      ...buildFinanceAndAdminPaths(),
    },
  }
}
