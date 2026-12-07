'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button, Badge, Skeleton } from '@/components/ui'
import { formatDistanceToNow } from 'date-fns'
import { enUS, th } from 'date-fns/locale'
import { ConfirmDeleteButton } from './ConfirmDeleteButton'
import { InviteMemberModal } from './InviteMemberModal'
import { useTeam } from './use-team'

export default function TeamPage() {
  const t = useTranslations('teamPage')
  const tStatus = useTranslations('status')
  const locale = useLocale()
  const dateLocale = locale === 'th' ? th : enUS
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false)
  const { data, currentUser, isLoading, error, reloadTeam, dropMember, dropInvitation, canRemove } =
    useTeam()

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton height="2rem" width="200px" />
        <Skeleton height="10rem" width="100%" />
      </div>
    )
  }

  return (
    <div className="pb-12">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" style={{ color: 'var(--color-text)' }}>
            {t('title')}
          </h1>
          <p className="text-sm mt-1" style={{ color: 'var(--color-text-muted)' }}>
            {t('description')}
          </p>
        </div>
        <Button
          className="flex w-full items-center gap-2 sm:w-auto"
          onClick={() => setIsInviteModalOpen(true)}
        >
          <span className="material-symbols-outlined text-base">person_add</span>
          {t('invite')}
        </Button>
      </div>

      {!currentUser?.tenantId && (
        <div
          className="mb-5 p-4 rounded-[var(--radius-md)] border"
          style={{
            color: 'var(--color-warning, #e67e22)',
            borderColor: 'var(--color-warning, #e67e22)',
          }}
        >
          {t('tenantRequired')}
        </div>
      )}

      {error && (
        <div
          className="mb-5 p-4 rounded-[var(--radius-md)] border"
          style={{ color: 'var(--color-error)', borderColor: 'var(--color-error)' }}
        >
          {error}
        </div>
      )}

      <div className="editorial-card-elevated overflow-hidden mb-6">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr style={{ backgroundColor: 'var(--color-surface-low)' }}>
                {[t('nameEmail'), t('role'), t('status'), t('joinedAt'), t('actions')].map(
                  (label, index) => (
                    <th
                      key={label}
                      className={`${index === 4 ? 'text-right' : 'text-left'} p-4 font-semibold`}
                      style={{ color: 'var(--color-text-muted)' }}
                    >
                      {label}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody>
              {data.members.map((member) => (
                <tr key={member.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                  <td className="p-4">
                    <div className="flex items-center gap-3">
                      <div
                        className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold"
                        style={{
                          backgroundColor: 'var(--color-primary)',
                          color: 'var(--color-on-primary)',
                        }}
                      >
                        {member.name.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <p className="font-medium" style={{ color: 'var(--color-text)' }}>
                          {member.name} {member.id === currentUser?.id && `(${t('you')})`}
                        </p>
                        <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                          {member.email}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="p-4">
                    <Badge
                      variant={
                        member.role === 'owner' || member.role === 'admin' ? 'default' : 'outline'
                      }
                    >
                      {member.role}
                    </Badge>
                  </td>
                  <td className="p-4">
                    <Badge variant={member.isActive ? 'success' : 'error'}>
                      {member.isActive ? tStatus('active') : tStatus('inactive')}
                    </Badge>
                  </td>
                  <td className="p-4 text-xs" style={{ color: 'var(--color-text-muted)' }}>
                    {formatDistanceToNow(new Date(member.createdAt), {
                      addSuffix: true,
                      locale: dateLocale,
                    })}
                  </td>
                  <td className="p-4 text-right">
                    {canRemove(member) && (
                      <ConfirmDeleteButton
                        url={`/api/tenant/members/${encodeURIComponent(member.id)}`}
                        label={t('remove')}
                        confirmMessage={t('removeConfirm', { name: member.name })}
                        successMessage={t('removeSuccess')}
                        errorMessage={t('removeError')}
                        onDeleted={() => dropMember(member.id)}
                      />
                    )}
                  </td>
                </tr>
              ))}

              {data.invitations.map((invite) => (
                <tr key={invite.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                  <td className="p-4">
                    <div className="flex items-center gap-3">
                      <div
                        className="w-8 h-8 rounded-full border border-dashed flex items-center justify-center text-xs font-bold"
                        style={{
                          borderColor: 'var(--color-border)',
                          color: 'var(--color-text-faint)',
                        }}
                      >
                        ?
                      </div>
                      <div>
                        <p
                          className="font-medium italic"
                          style={{ color: 'var(--color-text-muted)' }}
                        >
                          {t('waiting')}
                        </p>
                        <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                          {invite.email}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="p-4">
                    <Badge variant="outline">{t('member')}</Badge>
                  </td>
                  <td className="p-4">
                    <Badge variant="warning">{tStatus('pending')}</Badge>
                  </td>
                  <td className="p-4 text-xs" style={{ color: 'var(--color-text-muted)' }}>
                    {t('sentAt')}{' '}
                    {formatDistanceToNow(new Date(invite.createdAt), {
                      addSuffix: true,
                      locale: dateLocale,
                    })}
                  </td>
                  <td className="p-4 text-right">
                    <ConfirmDeleteButton
                      url={`/api/tenant/invite/${encodeURIComponent(invite.id)}`}
                      label={t('cancelInvitation')}
                      confirmMessage={t('cancelConfirm', { email: invite.email })}
                      successMessage={t('cancelSuccess')}
                      errorMessage={t('cancelError')}
                      onDeleted={() => dropInvitation(invite.id)}
                    />
                  </td>
                </tr>
              ))}

              {data.members.length === 0 && data.invitations.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="p-8 text-center text-sm"
                    style={{ color: 'var(--color-text-faint)' }}
                  >
                    {t('empty')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <InviteMemberModal
        isOpen={isInviteModalOpen}
        tenantId={currentUser?.tenantId}
        onClose={() => setIsInviteModalOpen(false)}
        onInvited={reloadTeam}
      />
    </div>
  )
}
