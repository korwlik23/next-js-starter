'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'react-hot-toast'
import { Button, ConfirmModal } from '@/components/ui'
import { api } from '@/services/apiClient'

type Props = {
  url: string
  label: string
  confirmMessage: string
  successMessage: string
  errorMessage: string
  onDeleted: () => void
}

/** ปุ่มในแถวของตารางทีมที่ต้องยืนยันก่อนเรียก DELETE — ใช้กับสมาชิกและคำเชิญ */
export function ConfirmDeleteButton({
  url,
  label,
  confirmMessage,
  successMessage,
  errorMessage,
  onDeleted,
}: Props) {
  const tCommon = useTranslations('common')
  const [isOpen, setIsOpen] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const handleDelete = async () => {
    setIsDeleting(true)
    try {
      const result = await api.delete(url)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success(successMessage)
      setIsOpen(false)
      onDeleted()
    } catch {
      toast.error(errorMessage)
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => setIsOpen(true)}>
        {label}
      </Button>
      <ConfirmModal
        is_open={isOpen}
        onClose={() => !isDeleting && setIsOpen(false)}
        onConfirm={() => void handleDelete()}
        title={label}
        message={confirmMessage}
        confirm_text={label}
        cancel_text={tCommon('no')}
        is_loading={isDeleting}
        variant="danger"
      />
    </>
  )
}
