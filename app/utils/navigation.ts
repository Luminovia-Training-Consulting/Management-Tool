import type { LuminoviaTone, UserRole } from '../../shared/schemas/common'

export interface AppRouteEntry {
  to: string
  labelKey: string
  groupKey: 'nav.groupWork' | 'nav.groupAdmin'
  icon: string
  tone: LuminoviaTone
  roles?: UserRole[]
  includeInSidebar?: boolean
}

export interface SidebarGroup {
  labelKey: 'nav.groupWork' | 'nav.groupAdmin'
  items: readonly AppRouteEntry[]
}

export const APP_ROUTES: readonly AppRouteEntry[] = [
  {
    to: '/',
    labelKey: 'nav.dashboard',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-layout-dashboard',
    tone: 'blue',
  },
  {
    to: '/board',
    labelKey: 'nav.board',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-briefcase',
    tone: 'sky',
    roles: ['admin', 'manager', 'lecturer', 'senior_lecturer'],
  },
  {
    to: '/courses',
    labelKey: 'nav.courses',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-book-open',
    tone: 'lilac',
  },
  {
    to: '/materials',
    labelKey: 'nav.materials',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-folder-open',
    tone: 'peach',
  },
  {
    to: '/calendar',
    labelKey: 'nav.calendar',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-calendar-days',
    tone: 'mint',
  },
  {
    to: '/directory',
    labelKey: 'nav.directory',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-users',
    tone: 'blue',
    roles: ['admin', 'manager', 'company'],
  },
  {
    to: '/finance',
    labelKey: 'nav.finance',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-wallet',
    tone: 'mint',
  },
  {
    to: '/import-export',
    labelKey: 'nav.importExport',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-arrow-left-right',
    tone: 'yellow',
    roles: ['admin', 'manager', 'company'],
  },
  {
    to: '/support',
    labelKey: 'nav.support',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-life-buoy',
    tone: 'sky',
  },
  {
    to: '/logs',
    labelKey: 'nav.logs',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-scroll-text',
    tone: 'slate',
    roles: ['admin', 'manager'],
  },
  {
    to: '/settings',
    labelKey: 'nav.settings',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-settings',
    tone: 'lilac',
    roles: ['admin'],
  },
  {
    to: '/profile',
    labelKey: 'nav.profile',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-user',
    tone: 'blue',
    includeInSidebar: false,
  },
]

export const SIDEBAR_GROUPS: readonly SidebarGroup[] = [
  {
    labelKey: 'nav.groupWork',
    items: APP_ROUTES.filter(
      (route) => route.groupKey === 'nav.groupWork' && route.includeInSidebar !== false,
    ),
  },
  {
    labelKey: 'nav.groupAdmin',
    items: APP_ROUTES.filter(
      (route) => route.groupKey === 'nav.groupAdmin' && route.includeInSidebar !== false,
    ),
  },
]
