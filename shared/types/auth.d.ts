declare module '#auth-utils' {
  interface User {
    id: string
    discordId: string
    name: string
    avatarUrl: string | null
    role: 'EDITOR' | 'VIEWER'
  }
}

export {}
