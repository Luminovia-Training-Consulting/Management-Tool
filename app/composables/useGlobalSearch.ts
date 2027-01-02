import type { LuminoviaTone, UserRole } from '#shared/schemas/common'
import { APP_ROUTES } from '~/utils/navigation'

export type GlobalSearchKind =
  | 'route'
  | 'course'
  | 'board'
  | 'lecturer'
  | 'company'
  | 'invoice'
  | 'wiki'
  | 'ticket'

export interface GlobalSearchItem {
  id: string
  kind: GlobalSearchKind
  title: string
  subtitle: string
  code?: string
  icon: string
  tone: LuminoviaTone
  to: string
  searchText: string
}

interface CourseLite {
  id: string
  courseCode: string
  title: string
  companyName?: string
  className?: string | null
  labels?: string[]
  status?: string
}

interface LecturerLite {
  id: string
  name: string
  email: string
  headline?: string
  city?: string
}

interface CompanyLite {
  id: string
  code: string
  name: string
  contactPerson?: string
  contactEmail?: string
  labelTone?: LuminoviaTone
}

interface InvoiceLite {
  id: string
  invoiceNumber: string
  courseCode?: string | null
  courseTitle?: string | null
  lecturerName?: string | null
  status?: string
}

interface WikiLite {
  id: string
  slug?: string
  category?: string
  titleDe?: string
  titleEn?: string
  summaryDe?: string
  summaryEn?: string
  tone?: LuminoviaTone
}

interface TicketLite {
  id: string
  subject: string
  category?: string
  status?: string
}

const INDEX_TTL_MS = 60_000

let inFlight: Promise<void> | null = null
let inFlightKey = ''
let indexSeq = 0

function useGlobalSearchState() {
  return {
    cachedItems: useState<GlobalSearchItem[]>('lum_gsearch_items', () => []),
    cachedForKey: useState<string>('lum_gsearch_key', () => ''),
    cachedAt: useState<number>('lum_gsearch_at', () => 0),
    isLoading: useState<boolean>('lum_gsearch_loading', () => false),
  }
}

export function clearGlobalSearchCache() {
  const { cachedItems, cachedForKey, cachedAt, isLoading } = useGlobalSearchState()
  indexSeq += 1
  cachedItems.value = []
  cachedForKey.value = ''
  cachedAt.value = 0
  isLoading.value = false
  inFlight = null
  inFlightKey = ''
}

export function useGlobalSearch() {
  const { user, isManagement, isLecturer } = useAuthSession()
  const { locale, t } = useLocale()
  const { cachedItems, cachedForKey, cachedAt, isLoading } = useGlobalSearchState()

  const allowedRoutes = computed(() => {
    const role = user.value?.role as UserRole | undefined
    return APP_ROUTES.filter((item) => {
      if (!item.roles) return true
      return role ? item.roles.includes(role) : false
    })
  })

  const routeItems = computed<GlobalSearchItem[]>(() =>
    allowedRoutes.value.map((item) => {
      const title = t(item.labelKey)
      const subtitle = t(item.groupKey)
      return {
        id: `route:${item.to}`,
        kind: 'route',
        title,
        subtitle,
        code: item.to,
        icon: item.icon,
        tone: item.tone,
        to: item.to,
        searchText: `${title} ${subtitle} ${item.to}`.toLowerCase(),
      }
    }),
  )

  async function ensureIndex(force = false) {
    if (import.meta.server) return
    const currentUser = user.value
    if (!currentUser) {
      clearGlobalSearchCache()
      return
    }
    const key = `${currentUser.id}:${currentUser.role}:${Boolean(currentUser.isLecturer)}:${locale.value}`
    const now = Date.now()
    if (!force && cachedForKey.value === key && now - cachedAt.value < INDEX_TTL_MS) {
      return
    }
    if (inFlight && inFlightKey === key && !force) return inFlight

    const mySeq = ++indexSeq
    isLoading.value = true
    inFlightKey = key
    const run = (async () => {
      try {
        const isMgmt = isManagement.value
        const isLec = isLecturer.value
        const isCompany = currentUser.role === 'company'
        let hadError = false
        const safeFetch = <T>(url: string) =>
          $fetch<T[]>(url).catch(() => {
            hadError = true
            return [] as T[]
          })

        const [coursesRes, lecturersRes, companiesRes, invoicesRes, wikiRes, ticketsRes] =
          await Promise.all([
            safeFetch<CourseLite>('/api/courses'),
            isMgmt || isCompany ? safeFetch<LecturerLite>('/api/lecturers') : Promise.resolve([]),
            isMgmt || isCompany ? safeFetch<CompanyLite>('/api/companies') : Promise.resolve([]),
            !isCompany ? safeFetch<InvoiceLite>('/api/invoices') : Promise.resolve([]),
            safeFetch<WikiLite>('/api/wiki'),
            safeFetch<TicketLite>('/api/support/tickets'),
          ])

        if (mySeq !== indexSeq || user.value?.id !== currentUser.id) return
        if (hadError) {
          cachedItems.value = []
          cachedForKey.value = ''
          cachedAt.value = 0
          return
        }

        const next: GlobalSearchItem[] = []

        for (const c of Array.isArray(coursesRes) ? coursesRes : []) {
          const isOpenBoard = c.status === 'published' && (isLec || isMgmt)
          const isOpenOnlyForLecturer = c.status === 'published' && isLec && !isMgmt
          const subtitle = [c.companyName, c.className, ...(c.labels ?? [])]
            .filter(Boolean)
            .join(' · ')
          if (!isOpenOnlyForLecturer) {
            next.push({
              id: `course:${c.id}`,
              kind: 'course',
              title: c.title,
              subtitle: subtitle || c.status || '',
              code: c.courseCode,
              icon: 'i-lucide-book-open',
              tone: 'blue',
              to: `/courses?search=${encodeURIComponent(c.courseCode || c.title)}`,
              searchText:
                `${c.title} ${c.courseCode} ${c.companyName ?? ''} ${c.className ?? ''} ${(c.labels ?? []).join(' ')} ${c.status ?? ''}`.toLowerCase(),
            })
          }
          if (isOpenBoard) {
            next.push({
              id: `board:${c.id}`,
              kind: 'board',
              title: c.title,
              subtitle: [c.companyName, ...(c.labels ?? [])].filter(Boolean).join(' · '),
              code: c.courseCode,
              icon: 'i-lucide-briefcase-business',
              tone: 'sky',
              to: `/board?search=${encodeURIComponent(c.courseCode || c.title)}`,
              searchText:
                `${c.title} ${c.courseCode} ${c.companyName ?? ''} ${(c.labels ?? []).join(' ')} stellenbörse board`.toLowerCase(),
            })
          }
        }

        for (const lec of Array.isArray(lecturersRes) ? lecturersRes : []) {
          next.push({
            id: `lecturer:${lec.id}`,
            kind: 'lecturer',
            title: lec.name,
            subtitle: [lec.headline, lec.city, lec.email].filter(Boolean).join(' · '),
            icon: 'i-lucide-graduation-cap',
            tone: 'mint',
            to: `/directory?tab=lecturers&search=${encodeURIComponent(lec.name)}`,
            searchText:
              `${lec.name} ${lec.email} ${lec.headline ?? ''} ${lec.city ?? ''}`.toLowerCase(),
          })
        }

        for (const comp of Array.isArray(companiesRes) ? companiesRes : []) {
          next.push({
            id: `company:${comp.id}`,
            kind: 'company',
            title: comp.name,
            subtitle: [comp.contactPerson, comp.contactEmail].filter(Boolean).join(' · '),
            code: comp.code,
            icon: 'i-lucide-building-2',
            tone: comp.labelTone ?? 'lilac',
            to: `/directory?tab=companies&search=${encodeURIComponent(comp.code || comp.name)}`,
            searchText:
              `${comp.name} ${comp.code} ${comp.contactPerson ?? ''} ${comp.contactEmail ?? ''}`.toLowerCase(),
          })
        }

        for (const inv of Array.isArray(invoicesRes) ? invoicesRes : []) {
          next.push({
            id: `invoice:${inv.id}`,
            kind: 'invoice',
            title: inv.invoiceNumber,
            subtitle: [inv.courseTitle, inv.lecturerName, inv.status].filter(Boolean).join(' · '),
            code: inv.courseCode ?? undefined,
            icon: 'i-lucide-receipt-euro',
            tone: 'yellow',
            to: `/finance?search=${encodeURIComponent(inv.invoiceNumber)}`,
            searchText:
              `${inv.invoiceNumber} ${inv.courseCode ?? ''} ${inv.courseTitle ?? ''} ${inv.lecturerName ?? ''} ${inv.status ?? ''}`.toLowerCase(),
          })
        }

        for (const w of Array.isArray(wikiRes) ? wikiRes : []) {
          const title =
            (locale.value === 'en' ? w.titleEn || w.titleDe : w.titleDe || w.titleEn) ?? ''
          const summary =
            (locale.value === 'en' ? w.summaryEn || w.summaryDe : w.summaryDe || w.summaryEn) ?? ''
          if (!title) continue
          next.push({
            id: `wiki:${w.id}`,
            kind: 'wiki',
            title,
            subtitle: summary,
            code: w.category,
            icon: 'i-lucide-book-marked',
            tone: w.tone ?? 'lilac',
            to: `/support?tab=wiki&search=${encodeURIComponent(title)}`,
            searchText: `${title} ${summary} ${w.category ?? ''} ${w.slug ?? ''}`.toLowerCase(),
          })
        }

        for (const tk of Array.isArray(ticketsRes) ? ticketsRes : []) {
          next.push({
            id: `ticket:${tk.id}`,
            kind: 'ticket',
            title: tk.subject,
            subtitle: [tk.category, tk.status].filter(Boolean).join(' · '),
            icon: 'i-lucide-life-buoy',
            tone: 'peach',
            to: `/support?tab=tickets&search=${encodeURIComponent(tk.subject)}`,
            searchText: `${tk.subject} ${tk.category ?? ''} ${tk.status ?? ''}`.toLowerCase(),
          })
        }

        if (mySeq !== indexSeq || user.value?.id !== currentUser.id) return
        cachedItems.value = next
        cachedForKey.value = key
        cachedAt.value = now
      } finally {
        if (mySeq === indexSeq) {
          isLoading.value = false
          inFlight = null
        }
      }
    })()
    inFlight = run
    return run
  }

  function search(rawQuery: string, limit = 24): GlobalSearchItem[] {
    const tokens = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)

    if (tokens.length === 0) {
      return routeItems.value.slice(0, limit)
    }

    const matchesTokens = (item: GlobalSearchItem) =>
      tokens.every((tok) => item.searchText.includes(tok))

    // Matching routes MUST always rank first so keyboard navigation & E2E jump tests stay deterministic.
    const matchedRoutes = routeItems.value.filter(matchesTokens)
    const activeKey = user.value
      ? `${user.value.id}:${user.value.role}:${Boolean((user.value as { isLecturer?: boolean }).isLecturer)}:${locale.value}`
      : ''
    const matchedEntities =
      activeKey && cachedForKey.value === activeKey ? cachedItems.value.filter(matchesTokens) : []
    return [...matchedRoutes, ...matchedEntities].slice(0, limit)
  }

  return {
    isLoading,
    ensureIndex,
    search,
  }
}
