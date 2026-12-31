import type { UserRole } from '#shared/schemas/common'

export interface AppRouteEntry {
  to: string
  labelKey: string
  groupKey: 'nav.groupWork' | 'nav.groupAdmin'
  icon: string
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
  },
  {
    to: '/board',
    labelKey: 'nav.board',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-briefcase',
    roles: ['admin', 'manager', 'lecturer'],
  },
  {
    to: '/courses',
    labelKey: 'nav.courses',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-book-open',
  },
  {
    to: '/materials',
    labelKey: 'nav.materials',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-folder-open',
  },
  {
    to: '/calendar',
    labelKey: 'nav.calendar',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-calendar-days',
  },
  {
    to: '/directory',
    labelKey: 'nav.directory',
    groupKey: 'nav.groupWork',
    icon: 'i-lucide-users',
    roles: ['admin', 'manager', 'company'],
  },
  {
    to: '/finance',
    labelKey: 'nav.finance',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-wallet',
  },
  {
    to: '/import-export',
    labelKey: 'nav.importExport',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-arrow-left-right',
    roles: ['admin', 'manager', 'company'],
  },
  {
    to: '/support',
    labelKey: 'nav.support',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-life-buoy',
  },
  {
    to: '/logs',
    labelKey: 'nav.logs',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-scroll-text',
    roles: ['admin', 'manager'],
  },
  {
    to: '/settings',
    labelKey: 'nav.settings',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-settings',
    roles: ['admin'],
  },
  {
    to: '/profile',
    labelKey: 'nav.profile',
    groupKey: 'nav.groupAdmin',
    icon: 'i-lucide-user',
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
