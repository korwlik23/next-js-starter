'use client'

import { Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Alert, Button, Skeleton } from '@/components/ui'
import { NewAccountForm } from './NewAccountForm'
import { useInvitation } from './use-invitation'

function InviteLoading() {
  const tCommon = useTranslations('common')

  return (
    <div role="status" aria-label={tCommon('loading')} className="space-y-4">
      <Skeleton height="2rem" width="70%" />
      <Skeleton height="1rem" width="100%" />
      <Skeleton height="10rem" width="100%" />
    </div>
  )
}

function InviteContent() {
  const token = useSearchParams().get('token')
  const t = useTranslations('invitePage')
  const { state, problem, isAccepting, accept, retry, switchAccount } = useInvitation(
    token,
    t('networkError')
  )

  if (state.status === 'loading') return <InviteLoading />

  if (state.status === 'invalid' || state.status === 'error') {
    const isInvalid = state.status === 'invalid'

    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-black" style={{ color: 'var(--color-text)' }}>
          {isInvalid ? t('invalidTitle') : t('loadErrorTitle')}
        </h1>
        <Alert variant="error">{isInvalid ? t('invalidDescription') : t('networkError')}</Alert>
        {!isInvalid && (
          <Button type="button" className="w-full" onClick={retry}>
            {t('retry')}
          </Button>
        )}
        <Link
          href="/login"
          className="block text-sm font-semibold hover:underline"
          style={{ color: 'var(--color-primary)' }}
        >
          {t('backToLogin')}
        </Link>
      </div>
    )
  }

  const { invitation } = state
  const loginUrl = `/login?callbackUrl=${encodeURIComponent(
    `/invite?token=${encodeURIComponent(token ?? '')}`
  )}`
  const needsLogin = problem?.code === 'INVITE_LOGIN_REQUIRED'
  const isWrongAccount = problem?.code === 'INVITE_EMAIL_MISMATCH'

  return (
    <div className="space-y-6">
      <header>
        <h1
          className="text-2xl sm:text-3xl font-black mb-2 break-words"
          style={{ color: 'var(--color-text)' }}
        >
          {t('title', { team: invitation.tenantName })}
        </h1>
        <p className="text-sm break-words" style={{ color: 'var(--color-text-muted)' }}>
          {t('description', { email: invitation.email, role: invitation.roleName })}
        </p>
      </header>

      {problem && <Alert variant={needsLogin ? 'neutral' : 'error'}>{problem.message}</Alert>}

      {!invitation.accountExists && !needsLogin && !isWrongAccount && (
        <NewAccountForm email={invitation.email} isSubmitting={isAccepting} onSubmit={accept} />
      )}

      {invitation.accountExists && !needsLogin && !isWrongAccount && (
        <Button
          type="button"
          size="lg"
          className="w-full"
          isLoading={isAccepting}
          onClick={() => void accept()}
        >
          {t('join')}
        </Button>
      )}

      {(needsLogin || isWrongAccount) && (
        <Button
          type="button"
          size="lg"
          className="w-full"
          isLoading={isAccepting}
          onClick={() =>
            isWrongAccount ? void switchAccount(loginUrl) : window.location.assign(loginUrl)
          }
        >
          {isWrongAccount ? t('switchAccount') : t('signIn')}
        </Button>
      )}
    </div>
  )
}

export default function InvitePage() {
  return (
    <Suspense fallback={<InviteLoading />}>
      <InviteContent />
    </Suspense>
  )
}
