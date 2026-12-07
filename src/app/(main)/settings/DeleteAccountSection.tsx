'use client'

import { type FormEvent, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useAuthStore } from '@/store/authStore'
import { Button, Input, Modal } from '@/components/ui'
import { deleteAccountRequest } from './api'

/** ปิดบัญชีของตัวเอง ต้องยืนยันด้วยรหัสผ่าน */
export function DeleteAccountSection() {
  const t = useTranslations('settingsPage')
  const tCommon = useTranslations('common')
  const clearUser = useAuthStore((s) => s.clearUser)
  const [isOpen, setIsOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)

  const close = () => {
    if (isDeleting) return
    setIsOpen(false)
    setPassword('')
    setError('')
  }

  const handleDelete = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!password || isDeleting) return

    setError('')
    setIsDeleting(true)
    try {
      const result = await deleteAccountRequest(password)
      if (result.error) {
        setError(result.error)
        setIsDeleting(false)
        return
      }
      clearUser()
      window.location.assign('/login')
    } catch {
      setError(t('deleteAccountError'))
      setIsDeleting(false)
    }
  }

  return (
    <section className="p-4 sm:p-5 border border-[var(--color-error)]/20 rounded-[var(--radius-md)] bg-[var(--color-error)]/5">
      <h2 className="text-sm font-bold mb-1 text-[var(--color-error)]">{t('dangerZone')}</h2>
      <p className="text-xs mb-6" style={{ color: 'var(--color-text-muted)' }}>
        {t('dangerDescription')}
      </p>
      <Button type="button" variant="danger" size="md" onClick={() => setIsOpen(true)}>
        {t('deleteAccount')}
      </Button>

      <Modal is_open={isOpen} onClose={close} title={t('deleteAccount')} size="sm">
        <form method="post" onSubmit={handleDelete} className="space-y-5">
          <p className="text-sm text-neutral-400">{t('deleteAccountConfirm')}</p>
          <Input
            id="delete-account-password"
            label={t('currentPassword')}
            type="password"
            autoComplete="current-password"
            error={error || undefined}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={isDeleting}
            required
          />
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={close} disabled={isDeleting}>
              {tCommon('cancel')}
            </Button>
            <Button type="submit" variant="danger" isLoading={isDeleting} disabled={!password}>
              {t('deleteAccount')}
            </Button>
          </div>
        </form>
      </Modal>
    </section>
  )
}
