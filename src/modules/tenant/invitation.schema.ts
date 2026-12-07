import { z } from 'zod'

export const createInvitationSchema = z.object({
  email: z.string().trim().email(),
  roleId: z.string().min(1),
  tenantId: z.string().min(1),
})

export const previewInvitationSchema = z.object({
  token: z.string().min(1),
})

export const acceptInvitationSchema = z.object({
  token: z.string().min(1),
  name: z.string().optional(),
  password: z.string().optional(),
  confirmPassword: z.string().optional(),
})

export type CreateInvitationInput = z.infer<typeof createInvitationSchema>
export type PreviewInvitationInput = z.infer<typeof previewInvitationSchema>
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>
