'use client'

import { useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Button, Input } from '@/components/ui'
import { createRegisterSchema, type RegisterInput } from '@/modules/auth/schema'
import type { NewAccountInput } from './use-invitation'

type Props = {
  email: string
  isSubmitting: boolean
  onSubmit: (account: NewAccountInput) => Promise<void>
}

/** ฟอร์มสร้างบัญชีของผู้ถูกเชิญที่ยังไม่มีบัญชี — อีเมลมาจากคำเชิญ แก้ไม่ได้ */
export function NewAccountForm({ email, isSubmitting, onSubmit }: Props) {
  const t = useTranslations('invitePage')
  const tValidation = useTranslations('validation')

  const schema = useMemo(
    () =>
      createRegisterSchema({
        invalidEmail: tValidation('invalidEmail'),
        nameMin: tValidation('nameMin'),
        passwordMin6: tValidation('passwordMin6'),
        passwordMin8: tValidation('passwordMin8'),
        passwordMismatch: tValidation('passwordMismatch'),
        tokenRequired: tValidation('tokenRequired'),
        refreshTokenRequired: tValidation('refreshTokenRequired'),
      }),
    [tValidation]
  )

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<RegisterInput>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', email, password: '', confirmPassword: '' },
  })

  return (
    <form
      method="post"
      onSubmit={handleSubmit(({ name, password, confirmPassword }) =>
        onSubmit({ name, password, confirmPassword })
      )}
      className="space-y-5"
      noValidate
    >
      <Input
        id="invite-email"
        label={t('email')}
        type="email"
        autoComplete="username"
        readOnly
        {...register('email')}
      />
      <Input
        id="invite-name"
        label={t('name')}
        autoComplete="name"
        error={errors.name?.message}
        disabled={isSubmitting}
        {...register('name')}
      />
      <Input
        id="invite-password"
        label={t('password')}
        type="password"
        autoComplete="new-password"
        hint={t('passwordHint')}
        error={errors.password?.message}
        disabled={isSubmitting}
        {...register('password')}
      />
      <Input
        id="invite-confirm-password"
        label={t('confirmPassword')}
        type="password"
        autoComplete="new-password"
        error={errors.confirmPassword?.message}
        disabled={isSubmitting}
        {...register('confirmPassword')}
      />
      <Button type="submit" size="lg" className="w-full" isLoading={isSubmitting}>
        {t('createAndJoin')}
      </Button>
    </form>
  )
}
