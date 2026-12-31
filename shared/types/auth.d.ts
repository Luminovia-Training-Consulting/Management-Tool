import type { UserRole } from '../schemas/common'

declare module '#auth-utils' {
  interface User {
    id: string
    email: string
    name: string
    role: UserRole
    companyId: string | null
    sessionVersion: number
    isLecturer?: boolean
    canBookCourses?: boolean
    bio?: string
    avatarFileId?: string | null
  }

  interface UserSession {
    user?: User
    loggedInAt?: string
    refreshedAt?: string
    rememberMe?: boolean
  }
}

export {}
