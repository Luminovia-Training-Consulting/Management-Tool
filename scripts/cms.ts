import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createUserSchema } from '../shared/schemas/auth'
import { courseStatusSchema } from '../shared/schemas/common'
import { EXPORT_ENTITIES, type ExportEntity } from '../shared/schemas/import-export'
import {
  resetDatasetSchema,
  smtpTestSchema,
  updateSystemSettingsSchema,
} from '../shared/schemas/settings'
import type { SessionActor } from '../server/dao/audit.dao'
import { listCompanies } from '../server/dao/companies.dao'
import { listCourses } from '../server/dao/courses.dao'
import { listInvoices } from '../server/dao/finance.dao'
import { exportEntityData } from '../server/dao/import-export.dao'
import { getJobCounts } from '../server/dao/jobs.dao'
import {
  ensureDefaultAdminUser,
  getDatabaseHealth,
  syncDatabaseSchema,
} from '../server/dao/schema-sync.dao'
import {
  getEffectiveSmtpConfig,
  getSystemSettings,
  recordSmtpTestAudit,
  resetPlatformDataset,
  updateSystemSettings,
} from '../server/dao/settings.dao'
import { listTickets } from '../server/dao/support.dao'
import { importEntityEnvelope } from '../server/dao/universal-import.dao'
import { enqueueInviteEmail, getInviteTargetUser } from '../server/dao/user-onboarding.dao'
import { createUser, findUserForLogin, listUsers } from '../server/dao/users.dao'
import { clearFilesDirectory, ensureFilesDir } from '../server/utils/file-storage'
import { clearAllInviteTokens, issueInviteToken } from '../server/utils/invite-tokens'
import { verifyAndSendTestEmail } from '../server/utils/mailer'

type Flags = Record<string, string | boolean>
type ApiReq = <T>(path: string, init?: RequestInit) => Promise<T>

function parseCliArgs(argv: string[]): { positional: string[]; flags: Flags } {
  const positional: string[] = []
  const flags: Flags = {}
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i]
    if (!t) continue
    if (t === '--') {
      positional.push(...argv.slice(i + 1))
      break
    }
    if (!t.startsWith('--')) positional.push(t)
    else {
      const raw = t.slice(2),
        eq = raw.indexOf('=')
      if (eq > 0) flags[raw.slice(0, eq)] = raw.slice(eq + 1)
      else if (argv[i + 1] && !argv[i + 1]!.startsWith('--')) flags[raw] = argv[++i]!
      else flags[raw] = true
    }
  }
  return { positional, flags }
}

const getStr = (f: Flags, k: string) => (typeof f[k] === 'string' ? f[k] : undefined)
const hasFlag = (f: Flags, k: string) => f[k] === true || f[k] === 'true'
const parseEntity = (raw?: string): ExportEntity => {
  if (!raw || !EXPORT_ENTITIES.includes(raw as ExportEntity))
    throw new Error(`Ungültige Entität. Erlaubt: ${EXPORT_ENTITIES.join(', ')}`)
  return raw as ExportEntity
}
const parseSmtpUpdate = (cur: Record<string, unknown>, f: Flags) =>
  updateSystemSettingsSchema.parse({
    smtpHost: getStr(f, 'host') ?? cur.smtpHost,
    smtpPort: getStr(f, 'port') ?? cur.smtpPort,
    smtpSecure: f.secure !== undefined ? hasFlag(f, 'secure') : cur.smtpSecure,
    smtpUser: getStr(f, 'user') ?? cur.smtpUser,
    ...(getStr(f, 'pass') !== undefined ? { smtpPass: getStr(f, 'pass') } : {}),
    smtpFrom: getStr(f, 'from') ?? cur.smtpFrom,
    defaultLocale: cur.defaultLocale,
    defaultColorMode: cur.defaultColorMode,
    defaultOnboardingPassword: cur.defaultOnboardingPassword,
    defaultPlatformShareBps: cur.defaultPlatformShareBps,
  })
const parseUserCreate = (f: Flags) =>
  createUserSchema.parse({
    email: getStr(f, 'email'),
    name: getStr(f, 'name'),
    role: getStr(f, 'role'),
    password: getStr(f, 'password'),
    companyId: getStr(f, 'company-id') ?? null,
    sendInvite: hasFlag(f, 'send-invite'),
  })
const parseReset = (f: Flags) =>
  resetDatasetSchema.parse({
    confirmation: getStr(f, 'confirm') ?? '',
    keepWiki: !hasFlag(f, 'drop-wiki'),
    keepSettings: !hasFlag(f, 'drop-settings'),
  })
const maybeWriteOut = (payload: unknown, entity: string, f: Flags) => {
  const out = getStr(f, 'out')
  if (!out) return payload
  writeFileSync(resolve(out), JSON.stringify(payload, null, 2), 'utf8')
  return { exported: true, entity, out: resolve(out) }
}
const summarizeStats = (
  u: number,
  c: number,
  k: number,
  inv: Array<{ status: string }>,
  t: Array<{ status: string }>,
  jobCounts: Record<string, number>,
) => ({
  users: u,
  companies: c,
  courses: k,
  openInvoices: inv.filter((i) => i.status === 'open').length,
  openTickets: t.filter((x) => x.status === 'open' || x.status === 'in_progress').length,
  jobCounts,
})

function printHelp(): void {
  console.log(
    `Luminovia CLI (bun run cms) | Flags: --json | --url <url> | --auth-email <e> | --auth-password <pw>
  health | stats | help | users list | users invite --id <id>
  users create --email <e> --name <n> --role <admin|manager|lecturer|company> [--password <pw>] [--company-id <id>] [--send-invite]
  courses list [--status <draft|published|assigned|completed|cancelled>]
  smtp status | smtp test --to <email> | smtp set --host <h> --port <p> [--user <u>] [--pass <pw>] [--from <f>] [--secure]
  export <entity> [--out path.json] | import <file.json> | dataset reset --confirm "RESET LUMINOVIA" [--drop-wiki] [--drop-settings]`,
  )
}

async function syncSchemaQuiet(): Promise<void> {
  const orig = process.stdout.write.bind(process.stdout)
  process.stdout.write = (() => true) as typeof process.stdout.write
  try {
    await syncDatabaseSchema()
  } finally {
    process.stdout.write = orig
  }
}

async function resolveLocalActor(): Promise<SessionActor> {
  const email = (process.env.DEFAULT_ADMIN_EMAIL || 'info@luminovia.org').trim().toLowerCase()
  const found = findUserForLogin(email)
  if (found?.role === 'admin')
    return { id: found.id, email: found.email, name: found.name, role: 'admin', companyId: null }
  const hash = await Bun.password.hash(randomBytes(32).toString('base64url'), {
    algorithm: 'argon2id',
  })
  const ensured = ensureDefaultAdminUser({ email, passwordHash: hash })
  return {
    id: ensured.userId,
    email,
    name: 'Luminovia Administration',
    role: 'admin',
    companyId: null,
  }
}

async function createRemoteReq(baseUrl: string, flags: Flags, pos: string[]): Promise<ApiReq> {
  const origin = baseUrl.replace(/\/+$/, '')
  const isUserCreate = pos[0] === 'users' && pos[1] === 'create'
  const email =
    getStr(flags, 'auth-email') ??
    process.env.LUMINOVIA_EMAIL ??
    (isUserCreate ? undefined : getStr(flags, 'email'))
  const password =
    getStr(flags, 'auth-password') ??
    process.env.LUMINOVIA_PASSWORD ??
    (isUserCreate ? undefined : getStr(flags, 'password'))
  if (!email || !password)
    throw new Error(
      'Für --url werden LUMINOVIA_EMAIL/--auth-email und LUMINOVIA_PASSWORD/--auth-password benötigt.',
    )
  let cookie = ''
  const req: ApiReq = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers = new Headers(init.headers)
    if (cookie) headers.set('cookie', cookie)
    if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
    const res = await fetch(`${origin}${path}`, { ...init, headers })
    const pair = (res.headers.getSetCookie?.() ?? [])
      .filter((raw) => !/;\s*max-age\s*=\s*0(?:\s*;|$)/i.test(raw))
      .map((c) => c.split(';')[0]?.trim() ?? '')
      .find(
        (c) =>
          c.startsWith('nuxt-auth-session=') &&
          c.slice('nuxt-auth-session='.length).trim().length > 0,
      )
    if (pair) cookie = pair
    if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${(await res.text()).slice(0, 300)}`)
    return (await res.json()) as T
  }
  await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) })
  return req
}

async function runRemote(pos: string[], f: Flags, baseUrl: string): Promise<unknown> {
  const [cmd, sub, arg3] = pos
  if (cmd === 'health') {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/health`)
    if (!res.ok)
      throw new Error(`HTTP ${res.status} /api/health: ${(await res.text()).slice(0, 300)}`)
    return res.json()
  }
  const req = await createRemoteReq(baseUrl, f, pos)
  if (cmd === 'stats') {
    const [u, c, k, inv, t, l] = await Promise.all([
      req<unknown[]>('/api/users'),
      req<unknown[]>('/api/companies'),
      req<unknown[]>('/api/courses'),
      req<Array<{ status: string }>>('/api/invoices'),
      req<Array<{ status: string }>>('/api/support/tickets'),
      req<{ jobCounts: Record<string, number> }>('/api/admin/logs?limit=1'),
    ])
    return summarizeStats(u.length, c.length, k.length, inv, t, l.jobCounts)
  }
  if (cmd === 'users' && sub === 'list') return req('/api/users')
  if (cmd === 'users' && sub === 'create')
    return req('/api/users', { method: 'POST', body: JSON.stringify(parseUserCreate(f)) })
  if (cmd === 'users' && sub === 'invite') {
    const id = getStr(f, 'id') ?? arg3
    if (!id) throw new Error('Parameter --id fehlt')
    return req(`/api/users/${encodeURIComponent(id)}/invite`, { method: 'POST' })
  }
  if (cmd === 'courses' && sub === 'list') {
    const st = getStr(f, 'status')
    return req(
      `/api/courses${st ? `?status=${encodeURIComponent(courseStatusSchema.parse(st))}` : ''}`,
    )
  }
  if (cmd === 'smtp' && sub === 'status') return req('/api/admin/settings')
  if (cmd === 'smtp' && sub === 'set') {
    const cur = await req<Record<string, unknown>>('/api/admin/settings')
    return req('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(parseSmtpUpdate(cur, f)),
    })
  }
  if (cmd === 'smtp' && sub === 'test')
    return req('/api/admin/settings/smtp-test', {
      method: 'POST',
      body: JSON.stringify(smtpTestSchema.parse({ to: getStr(f, 'to') })),
    })
  if (cmd === 'export') {
    const entity = parseEntity(sub)
    return maybeWriteOut(
      await req(`/api/export/${encodeURIComponent(entity)}?format=json`),
      entity,
      f,
    )
  }
  if (cmd === 'import' && sub)
    return req('/api/import/entity', {
      method: 'POST',
      body: JSON.stringify(JSON.parse(readFileSync(resolve(sub), 'utf8'))),
    })
  if (cmd === 'dataset' && sub === 'reset')
    return req('/api/admin/dataset/reset', { method: 'POST', body: JSON.stringify(parseReset(f)) })
  throw new Error(`Unbekannter Befehl: ${pos.join(' ')}`)
}

function queueLocalInvite(
  actor: SessionActor,
  user: { id: string; email: string; name: string },
  hasPw: boolean,
) {
  const entry = issueInviteToken(user.id, user.email, user.name)
  const base = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '')
  enqueueInviteEmail(actor, user.id, `${base}/activate?token=${entry.token}`, hasPw)
  return {
    userId: user.id,
    email: user.email,
    inviteQueued: true,
    note: 'Use --url for live server RAM invite tokens.',
  }
}

async function runLocal(pos: string[], f: Flags): Promise<unknown> {
  const [cmd, sub, arg3] = pos
  await syncSchemaQuiet()
  if (cmd === 'health') {
    const database = getDatabaseHealth()
    return {
      ok: database.journalMode === 'wal' && database.foreignKeys === 1,
      version: process.env.BUILD_COMMIT?.slice(0, 6) || 'dev000',
      database,
      timezone: 'Europe/Berlin',
      timestamp: new Date().toISOString(),
    }
  }
  const actor = await resolveLocalActor()
  if (cmd === 'stats')
    return summarizeStats(
      listUsers(actor).length,
      listCompanies(actor).length,
      listCourses(actor).length,
      listInvoices(actor),
      listTickets(actor),
      getJobCounts() as unknown as Record<string, number>,
    )
  if (cmd === 'users' && sub === 'list') return listUsers(actor)
  if (cmd === 'users' && sub === 'create') {
    const input = parseUserCreate(f)
    const hasPw = Boolean(input.password && input.password.length >= 8)
    const hash = await Bun.password.hash(
      hasPw ? input.password! : randomBytes(32).toString('base64url'),
      { algorithm: 'argon2id' },
    )
    const created = createUser(actor, input, hash)
    return input.sendInvite || !hasPw
      ? { ...created, ...queueLocalInvite(actor, created, hasPw) }
      : created
  }
  if (cmd === 'users' && sub === 'invite') {
    const id = getStr(f, 'id') ?? arg3
    if (!id) throw new Error('Parameter --id fehlt')
    return queueLocalInvite(actor, getInviteTargetUser(actor, id), false)
  }
  if (cmd === 'courses' && sub === 'list') {
    const st = getStr(f, 'status')
    return listCourses(actor, st ? { status: courseStatusSchema.parse(st) } : undefined)
  }
  if (cmd === 'smtp' && sub === 'status') return getSystemSettings(actor)
  if (cmd === 'smtp' && sub === 'set')
    return updateSystemSettings(
      actor,
      parseSmtpUpdate(getSystemSettings(actor) as unknown as Record<string, unknown>, f),
    )
  if (cmd === 'smtp' && sub === 'test') {
    const input = smtpTestSchema.parse({ to: getStr(f, 'to') })
    const cfg = getEffectiveSmtpConfig()
    if (!cfg) throw new Error('Kein SMTP-Server konfiguriert / SMTP not configured.')
    const res = await verifyAndSendTestEmail(cfg, input.to)
    recordSmtpTestAudit(
      actor,
      input.to,
      true,
      res.messageId ? `messageId=${res.messageId}` : 'sent',
    )
    return { ok: true, to: input.to, messageId: res.messageId ?? null }
  }
  if (cmd === 'export') {
    const entity = parseEntity(sub)
    return maybeWriteOut(exportEntityData(actor, entity), entity, f)
  }
  if (cmd === 'import' && sub)
    return importEntityEnvelope(actor, JSON.parse(readFileSync(resolve(sub), 'utf8')))
  if (cmd === 'dataset' && sub === 'reset') {
    const res = resetPlatformDataset(actor, parseReset(f))
    clearAllInviteTokens()
    clearFilesDirectory(ensureFilesDir())
    return { reset: true, deletedFiles: res.deletedFiles.length }
  }
  throw new Error(`Unbekannter Befehl: ${pos.join(' ')}`)
}

async function main(): Promise<void> {
  const { positional, flags } = parseCliArgs(process.argv.slice(2))
  if (positional.length === 0 || positional[0] === 'help' || hasFlag(flags, 'help')) {
    printHelp()
    return
  }
  const url = getStr(flags, 'url')
  const result = url ? await runRemote(positional, flags, url) : await runLocal(positional, flags)
  console.log(JSON.stringify(result, null, 2))
}

main().catch((error: unknown) => {
  const msg = error instanceof Error ? error.message : String(error)
  const asJson = hasFlag(parseCliArgs(process.argv.slice(2)).flags, 'json')
  console.error(asJson ? JSON.stringify({ ok: false, error: msg }) : `Fehler / Error: ${msg}`)
  process.exit(1)
})
