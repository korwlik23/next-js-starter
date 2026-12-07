'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'react-hot-toast'
import { GetHighestRole, IsRoleAbove } from '@/lib/role-hierarchy'
import { api } from '@/services/apiClient'

export interface TeamMember {
  id: string
  name: string
  email: string
  avatar?: string
  role: string
  isActive: boolean
  createdAt: string
}

interface Invitation {
  id: string
  email: string
  roleId: string
  status: string
  expiresAt: string
  createdAt: string
}

interface TeamData {
  members: TeamMember[]
  invitations: Invitation[]
}

interface CurrentUser {
  id: string
  roles: string[]
  permissions?: string[]
  tenantId?: string | null
}

const EMPTY_TEAM: TeamData = { members: [], invitations: [] }

/** ข้อมูลทีมของผู้ใช้ปัจจุบัน และการอัปเดตรายการหลังแก้ไข */
export function useTeam() {
  const t = useTranslations('teamPage')
  const [data, setData] = useState<TeamData>(EMPTY_TEAM)
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    async function fetchData() {
      try {
        const [userRes, teamRes] = await Promise.all([
          api.get<CurrentUser>('/api/auth/me'),
          api.get<TeamData>('/api/tenant/members'),
        ])

        if (userRes.data) setCurrentUser(userRes.data)
        if (teamRes.error) setError(teamRes.error)
        setData(teamRes.data ?? EMPTY_TEAM)
      } catch {
        toast.error(t('loadError'))
      } finally {
        setIsLoading(false)
      }
    }
    void fetchData()
  }, [t])

  const reloadTeam = useCallback(async () => {
    const teamRes = await api.get<TeamData>('/api/tenant/members')
    if (teamRes.data) setData(teamRes.data)
  }, [])

  const dropMember = (memberId: string) =>
    setData((current) => ({
      ...current,
      members: current.members.filter((member) => member.id !== memberId),
    }))

  const dropInvitation = (invitationId: string) =>
    setData((current) => ({
      ...current,
      invitations: current.invitations.filter((invite) => invite.id !== invitationId),
    }))

  // ซ่อนปุ่มที่ API จะปฏิเสธอยู่แล้ว — การตรวจสิทธิ์จริงอยู่ฝั่ง server
  const canRemove = (member: TeamMember) => {
    if (!currentUser || member.id === currentUser.id) return false

    // เทียบตรงตัวเหมือน authorize() ฝั่ง server ซึ่งไม่รองรับ wildcard
    const hasPermission = Boolean(currentUser.permissions?.includes('user.update'))
    const ownRole = GetHighestRole(currentUser.roles)
    return hasPermission && ownRole !== null && IsRoleAbove(ownRole, member.role)
  }

  return {
    data,
    currentUser,
    isLoading,
    error,
    reloadTeam,
    dropMember,
    dropInvitation,
    canRemove,
  }
}
