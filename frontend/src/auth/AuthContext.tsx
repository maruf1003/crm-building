import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import axios from 'axios'
import { API_URL, refreshSession, setAccessToken, setLogoutHandler } from '../api/client'
import type { User } from '../api/types'
import { dropPushOnLogout } from '../lib/pwa'

interface AuthState {
  user: User | null
  ready: boolean
  canWrite: boolean
  login: (username: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

const Ctx = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    setLogoutHandler(() => {
      setAccessToken(null)
      setUser(null)
    })
    refreshSession().then((d) => {
      setUser(d?.user ?? null)
      setReady(true)
    })
  }, [])

  const login = useCallback(async (username: string, password: string) => {
    const { data } = await axios.post(`${API_URL}/api/auth/login/`, { username, password }, { withCredentials: true })
    setAccessToken(data.access)
    setUser(data.user)
  }, [])

  const logout = useCallback(async () => {
    await dropPushOnLogout().catch(() => undefined)
    await axios.post(`${API_URL}/api/auth/logout/`, null, { withCredentials: true }).catch(() => undefined)
    setAccessToken(null)
    setUser(null)
  }, [])

  return (
    <Ctx.Provider value={{ user, ready, canWrite: !!user?.can_write, login, logout }}>{children}</Ctx.Provider>
  )
}

export function useAuth() {
  const v = useContext(Ctx)
  if (!v) throw new Error('AuthProvider missing')
  return v
}
