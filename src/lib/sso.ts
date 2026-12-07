// ────────────────────────────────────────
// SSO — Social Sign-On Helper Functions
// รองรับ Google OAuth + GitHub OAuth
// ────────────────────────────────────────

import { logger } from '@/lib/logger'
import { describeError } from '@/utils/describe-error'

// ─── OAuth Provider Config
interface OAuthProviderConfig {
  client_id: string
  client_secret: string
  authorize_url: string
  token_url: string
  userinfo_url: string
  scopes: string[]
}

// ─── Provider configurations
const PROVIDERS: Record<string, OAuthProviderConfig> = {
  google: {
    client_id: process.env.GOOGLE_CLIENT_ID ?? '',
    client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    authorize_url: 'https://accounts.google.com/o/oauth2/v2/auth',
    token_url: 'https://oauth2.googleapis.com/token',
    userinfo_url: 'https://www.googleapis.com/oauth2/v3/userinfo',
    scopes: ['openid', 'email', 'profile'],
  },
  github: {
    client_id: process.env.GITHUB_CLIENT_ID ?? '',
    client_secret: process.env.GITHUB_CLIENT_SECRET ?? '',
    authorize_url: 'https://github.com/login/oauth/authorize',
    token_url: 'https://github.com/login/oauth/access_token',
    userinfo_url: 'https://api.github.com/user',
    scopes: ['read:user', 'user:email'],
  },
}

/** ไม่เก็บข้อความ เพราะ error ของ fetch อาจมีค่า Authorization header ติดมา */
function describeFetchError(error: unknown) {
  const { name, code } = describeError(error)
  return { name, code }
}

/**
 * สร้าง URL สำหรับ redirect ไปหน้า login ของ provider
 */
export function GetOAuthAuthorizeUrl(
  provider: string,
  callback_url: string,
  state: string
): string | null {
  const config = PROVIDERS[provider]
  if (!config || !config.client_id) {
    logger.warn(`[SSO] Provider '${provider}' is not configured`)
    return null
  }

  const params = new URLSearchParams({
    client_id: config.client_id,
    redirect_uri: callback_url,
    response_type: 'code',
    scope: config.scopes.join(' '),
    state,
  })

  return `${config.authorize_url}?${params.toString()}`
}

/**
 * แลก authorization code เป็น access token
 */
export async function ExchangeCodeForToken(
  provider: string,
  code: string,
  redirect_uri: string
): Promise<{ access_token: string; token_type: string } | null> {
  const config = PROVIDERS[provider]
  if (!config) return null

  try {
    const res = await fetch(config.token_url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        client_id: config.client_id,
        client_secret: config.client_secret,
        code,
        redirect_uri,
        grant_type: 'authorization_code',
      }),
    })

    if (!res.ok) {
      logger.error(`[SSO] Token exchange failed for ${provider}`, { status: res.status })
      return null
    }

    return await res.json()
  } catch (error) {
    logger.error(`[SSO] Token exchange error for ${provider}`, { error: describeFetchError(error) })
    return null
  }
}

/**
 * ดึงข้อมูลผู้ใช้จาก provider ด้วย access token
 */
export async function GetOAuthUserInfo(
  provider: string,
  access_token: string
): Promise<{ email: string | null; name: string; avatar?: string; provider_id: string } | null> {
  const config = PROVIDERS[provider]
  if (!config) return null

  try {
    const res = await fetch(config.userinfo_url, {
      headers: { Authorization: `Bearer ${access_token}` },
    })

    if (!res.ok) return null

    const data = await res.json()

    // แปลงข้อมูลให้อยู่ในรูปแบบเดียวกัน
    if (provider === 'google') {
      const providerId = typeof data.sub === 'string' ? data.sub.trim() : ''
      if (!providerId) return null

      const emailVerified = data.email_verified === true || data.email_verified === 'true'
      const email =
        emailVerified && typeof data.email === 'string' && data.email.trim()
          ? data.email.trim().toLowerCase()
          : null

      return {
        email,
        name: typeof data.name === 'string' ? data.name : '',
        avatar: typeof data.picture === 'string' ? data.picture : undefined,
        provider_id: providerId,
      }
    }

    if (provider === 'github') {
      const providerId =
        typeof data.id === 'number' && Number.isSafeInteger(data.id) && data.id > 0
          ? String(data.id)
          : typeof data.id === 'string'
            ? data.id.trim()
            : ''
      if (!providerId) return null

      let email: string | null = null
      try {
        const emailsRes = await fetch('https://api.github.com/user/emails', {
          headers: { Authorization: `Bearer ${access_token}` },
        })

        if (!emailsRes.ok) {
          logger.warn('[SSO] GitHub email lookup failed', { status: emailsRes.status })
        } else {
          const emails = await emailsRes.json()
          if (Array.isArray(emails)) {
            const primaryVerifiedEmail = emails.find(
              (entry) =>
                entry?.primary === true &&
                entry?.verified === true &&
                typeof entry?.email === 'string' &&
                entry.email.trim()
            )?.email

            if (typeof primaryVerifiedEmail === 'string') {
              email = primaryVerifiedEmail.trim().toLowerCase()
            }
          }
        }
      } catch (error) {
        // บัญชีที่ผูกไว้แล้วยังเข้าได้ด้วย provider id แม้ดึงอีเมลไม่สำเร็จ
        logger.warn('[SSO] GitHub email lookup failed', { error: describeFetchError(error) })
      }

      return {
        email,
        name:
          typeof data.name === 'string' && data.name
            ? data.name
            : typeof data.login === 'string'
              ? data.login
              : '',
        avatar: typeof data.avatar_url === 'string' ? data.avatar_url : undefined,
        provider_id: providerId,
      }
    }

    return null
  } catch (error) {
    logger.error(`[SSO] UserInfo fetch failed for ${provider}`, {
      error: describeFetchError(error),
    })
    return null
  }
}

/**
 * ตรวจสอบว่า provider ถูก configure แล้วหรือไม่
 */
export function IsProviderConfigured(provider: string): boolean {
  const config = PROVIDERS[provider]
  return !!(config?.client_id && config?.client_secret)
}

/**
 * รายชื่อ providers ที่พร้อมใช้งาน
 */
export function GetAvailableProviders(): string[] {
  return Object.keys(PROVIDERS).filter(IsProviderConfigured)
}
