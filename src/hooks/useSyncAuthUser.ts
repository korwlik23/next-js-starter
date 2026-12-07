'use client'

import { useEffect } from 'react'
import { api } from '@/services/apiClient'
import { useAuthStore } from '@/store/authStore'

type AuthUser = NonNullable<ReturnType<typeof useAuthStore.getState>['user']>

/**
 * ทำให้ผู้ใช้ใน store ตรงกับเจ้าของ session จริง
 *
 * การเข้าสู่ระบบผ่าน Google/GitHub จบด้วย redirect จาก server จึงไม่มีจุดให้หน้าเว็บ
 * เรียก setUser ถ้าไม่ sync store จะว่าง หรือค้างเป็นคนที่ใช้เบราว์เซอร์ก่อนหน้า
 * ถ้าเป็นคนเดิมจะไม่เขียนทับ เพราะ store อาจมีข้อมูลที่ /api/auth/me ไม่ได้ส่งมา
 */
export function useSyncAuthUser() {
  useEffect(() => {
    let isCurrent = true

    api
      .get<AuthUser>('/api/auth/me')
      .then(({ data }) => {
        if (!isCurrent || !data) return
        const { user, setUser } = useAuthStore.getState()
        if (user?.id !== data.id) setUser(data)
      })
      .catch(() => {
        // เครือข่ายมีปัญหา ใช้ข้อมูลเดิมใน store ต่อ
      })

    return () => {
      isCurrent = false
    }
  }, [])
}
