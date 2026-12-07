'use client'

import { type FormEvent, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Alert, Button, Input } from '@/components/ui'
import type { AuthUser } from '@/store/authStore'

/** login ผ่าน Google/GitHub เก็บ challenge ไว้ใน httpOnly cookie จึงไม่มี challengeId ฝั่งหน้าเว็บ */
export type MfaChallengeState = {
  challengeId?: string
  expiresAt?: string
}

interface MfaCodeFormProps {
  challenge: MfaChallengeState
  onVerified: (user: AuthUser) => void
  onExpired: () => void
  onCancel: () => void
}

export function MfaCodeForm({ challenge, onVerified, onExpired, onCancel }: MfaCodeFormProps) {
  const t = useTranslations('auth')
  const locale = useLocale()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [isVerifying, setIsVerifying] = useState(false)

  async function HandleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsVerifying(true)

    try {
      const res = await fetch('/api/auth/mfa/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId: challenge.challengeId, code: code.trim() }),
      })
      const json = await res.json()

      if (res.ok) {
        onVerified(json.data.user)
      } else if (json.code === 'MFA_CHALLENGE_INVALID') {
        onExpired()
      } else if (json.code === 'MFA_INVALID_CODE') {
        setError(t('mfa.invalidCode'))
      } else {
        setError(json.message ?? t('errors.server'))
      }
    } catch {
      setError(t('errors.network'))
    } finally {
      setIsVerifying(false)
    }
  }

  return (
    <form onSubmit={HandleSubmit} className="space-y-6" noValidate>
      <Input
        id="mfa-code"
        label={t('mfa.codeLabel')}
        placeholder={t('mfa.codePlaceholder')}
        hint={
          challenge.expiresAt &&
          t('mfa.expiresAt', { time: new Date(challenge.expiresAt).toLocaleTimeString(locale) })
        }
        autoComplete="one-time-code"
        autoFocus
        value={code}
        onChange={(event) => setCode(event.target.value)}
        required
      />

      {error && <Alert variant="error">{error}</Alert>}

      <div className="flex flex-col gap-3 pt-2">
        <Button type="submit" size="lg" isLoading={isVerifying} disabled={!code.trim()}>
          {isVerifying ? t('mfa.verifying') : t('mfa.continue')}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('mfa.useAnotherAccount')}
        </Button>
      </div>
    </form>
  )
}
