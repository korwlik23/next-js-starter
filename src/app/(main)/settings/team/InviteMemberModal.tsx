'use client'

import { type FormEvent, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'react-hot-toast'
import { Button, Input, Modal } from '@/components/ui'
import { api } from '@/services/apiClient'

type Props = {
  isOpen: boolean
  tenantId?: string | null
  onClose: () => void
  onInvited: () => Promise<void>
}

export function InviteMemberModal({ isOpen, tenantId, onClose, onInvited }: Props) {
  const t = useTranslations('teamPage')
  const tCommon = useTranslations('common')
  const [email, setEmail] = useState('')
  const [isInviting, setIsInviting] = useState(false)

  const handleInvite = async (event: FormEvent) => {
    event.preventDefault()
    if (!email) return
    if (!tenantId) {
      toast.error(t('missingTenant'))
      return
    }

    setIsInviting(true)
    try {
      const res = await api.post('/api/tenant/invite', { email, roleId: 'member', tenantId })
      if (res.error) {
        toast.error(res.error)
        return
      }
      toast.success(t('inviteSuccess'))
      onClose()
      setEmail('')
      await onInvited()
    } catch {
      toast.error(t('inviteError'))
    } finally {
      setIsInviting(false)
    }
  }

  return (
    <Modal is_open={isOpen} onClose={onClose} title={t('inviteTitle')}>
      <form onSubmit={handleInvite} className="space-y-6 pt-4">
        <Input
          label={t('recipientEmail')}
          type="email"
          placeholder={t('recipientEmailPlaceholder')}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
        <div
          className="bg-[var(--color-surface-mid)] p-4 rounded-lg text-xs"
          style={{ color: 'var(--color-text-muted)' }}
        >
          {t('inviteHint')}
        </div>
        <div className="flex flex-col-reverse gap-3 mt-6 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} type="button">
            {tCommon('cancel')}
          </Button>
          <Button variant="primary" type="submit" isLoading={isInviting}>
            {t('sendInvite')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
