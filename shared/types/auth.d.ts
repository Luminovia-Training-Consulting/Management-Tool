import type { UserRole } from '../schemas/common'

declare module '#auth-utils' {
  interface User {
    id: string
    email: string
    name: string
    role: UserRole
    companyId: string | null
    sessionVersion: number
    bio?: string
    avatarFileId?: string | null
  }

  interface UserSession {
    user?: User
    loggedInAt?: string
  }
}

export {}
