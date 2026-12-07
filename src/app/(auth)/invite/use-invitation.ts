'use client'

import { useCallback, useEffect, useState } from 'react'
import { useAuthStore } from '@/store/authStore'
import { api } from '@/services/apiClient'

export type InvitationPreview = {
  email: string
  tenantName: string
  roleName: string
  expiresAt: string
  accountExists: boolean
}

export type NewAccountInput = {
  name: string
  password: string
  confirmPassword: string
}

type LoadState =
  | { status: 'loading' }
  | { status: 'invalid' }
  | { status: 'error' }
  | { status: 'ready'; invitation: InvitationPreview }

export type AcceptProblem = { code: string | null; message: string }

/** โหลดรายละเอียดคำเชิญ และตอบรับ */
export function useInvitation(token: string | null, networkError: string) {
  const setUser = useAuthStore((s) => s.setUser)
  const clearUser = useAuthStore((s) => s.clearUser)
  const [state, setState] = useState<LoadState>({ status: token ? 'loading' : 'invalid' })
  const [problem, setProblem] = useState<AcceptProblem | null>(null)
  const [isAccepting, setIsAccepting] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!token) return
    let isCurrent = true

    api
      .post<InvitationPreview>('/api/invitations/preview', { token })
      .then((result) => {
        if (!isCurrent) return
        if (result.data) setState({ status: 'ready', invitation: result.data })
        // 4xx ที่ไม่ใช่ rate limit แปลว่าลิงก์ใช้ไม่ได้ ลองใหม่ก็ไม่ช่วย
        else if (result.status === 404 || result.status === 400) setState({ status: 'invalid' })
        else setState({ status: 'error' })
      })
      .catch(() => {
        if (isCurrent) setState({ status: 'error' })
      })

    return () => {
      isCurrent = false
    }
  }, [token, attempt])

  const retry = useCallback(() => {
    setState({ status: 'loading' })
    setAttempt((current) => current + 1)
  }, [])

  const accept = async (account?: NewAccountInput) => {
    setProblem(null)
    setIsAccepting(true)

    try {
      const result = await api.post('/api/invitations/accept', { token, ...account })
      if (result.error) {
        if (result.code === 'INVITE_INVALID') setState({ status: 'invalid' })
        else setProblem({ code: result.code, message: result.error })
        setIsAccepting(false)
        return
      }
    } catch {
      setProblem({ code: null, message: networkError })
      setIsAccepting(false)
      return
    }

    // ตอบรับสำเร็จแล้ว ถ้าโหลดโปรไฟล์ไม่ได้ก็ยังต้องพาไปต่อ ไม่ใช่แจ้งว่าล้มเหลว
    const me = await api.get<Parameters<typeof setUser>[0]>('/api/auth/me').catch(() => null)
    if (me?.data) setUser(me.data)
    else clearUser()

    // โหลดหน้าใหม่ทั้งหมดเพื่อให้ทุกส่วนใช้ cookie ของทีมใหม่
    window.location.assign('/dashboard')
  }

  const switchAccount = async (loginUrl: string) => {
    setIsAccepting(true)
    try {
      const result = await api.post('/api/auth/logout', {})
      if (result.error) {
        setProblem({ code: null, message: result.error })
        setIsAccepting(false)
        return
      }
      clearUser()
      window.location.assign(loginUrl)
    } catch {
      setProblem({ code: null, message: networkError })
      setIsAccepting(false)
    }
  }

  return { state, problem, isAccepting, accept, retry, switchAccount }
}
