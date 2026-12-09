import { NextRequest, NextResponse } from 'next/server'
import { GetStorageObject, VerifySignedStorageUrl } from '@/lib/storage'
import { logger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import { forbidden } from '@/utils/api'
import { getLocaleFromRequest, translate } from '@/i18n/server'
import { describeError } from '@/utils/describe-error'

export async function GET(request: NextRequest) {
  const key = request.nextUrl.searchParams.get('key')

  if (!key) {
    return NextResponse.json({ error: 'Missing storage key' }, { status: 400 })
  }

  const isValid = VerifySignedStorageUrl({
    key,
    expires: request.nextUrl.searchParams.get('expires'),
    signature: request.nextUrl.searchParams.get('signature'),
  })

  if (!isValid) {
    return NextResponse.json({ error: 'Invalid or expired signed URL' }, { status: 403 })
  }

  try {
    const privateUpload = await prisma.uploadedFile.findFirst({
      where: { storageKey: key, visibility: 'private' },
      select: { id: true },
    })
    const paymentSlip = await prisma.manualPayment.findFirst({
      where: { slipFile: { storageKey: key } },
      select: { id: true },
    })
    if (privateUpload || paymentSlip) {
      return forbidden(
        translate(getLocaleFromRequest(request), 'api.messages.privateFileNotPublic'),
        'PRIVATE_FILE_NOT_PUBLIC'
      )
    }

    const object = await GetStorageObject(key)
    return new NextResponse(new Uint8Array(object.body), {
      headers: {
        'Content-Type': object.contentType || 'application/octet-stream',
        'Cache-Control': 'private, max-age=60',
      },
    })
  } catch (error) {
    logger.error('Failed to read storage object', { error: describeError(error), key })
    return NextResponse.json({ error: 'File not found' }, { status: 404 })
  }
}
