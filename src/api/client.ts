import type { ApiRequestResult, DriveMode } from '../types/api'

const DEFAULT_PORT = 8000
const REQUEST_TIMEOUT_MS = 4500

function trimProtocol(value: string) {
  return value.replace(/^https?:\/\//i, '')
}

function stripPathAndQuery(value: string) {
  return value.split(/[/?#]/, 1)[0].trim()
}

function isValidIpv4(host: string) {
  const parts = host.split('.')
  if (parts.length !== 4) {
    return false
  }

  return parts.every((part) => {
    if (!/^\d+$/.test(part)) {
      return false
    }

    const value = Number(part)
    return value >= 0 && value <= 255 && String(value) === part
  })
}

function isValidHostname(host: string) {
  if (host === 'localhost') {
    return true
  }

  if (host.length > 253) {
    return false
  }

  const labels = host.split('.')
  if (labels.some((label) => label.length === 0)) {
    return false
  }

  return labels.every((label) => /^[a-zA-Z0-9-]+$/.test(label) && !label.startsWith('-') && !label.endsWith('-'))
}

export function normalizeConnectionTarget(rawValue: string) {
  const trimmed = rawValue.trim()
  if (!trimmed) {
    return {
      ok: false,
      value: '',
      errorMessage: 'IP address or hostname is required.',
    }
  }

  const withoutProtocol = trimProtocol(trimmed)
  const host = stripPathAndQuery(withoutProtocol)

  if (isValidIpv4(host) || isValidHostname(host)) {
    return { ok: true, value: host }
  }

  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    return {
      ok: false,
      value: host,
      errorMessage: 'IPv4 address is invalid.',
    }
  }

  return {
    ok: false,
    value: host,
    errorMessage: 'Use a valid IPv4 address or hostname.',
  }
}

export function buildBaseUrl(host: string) {
  return `http://${host}:${DEFAULT_PORT}`
}

function isJsonResponse(contentType: string) {
  return contentType.includes('application/json') || contentType.includes('+json')
}

async function readResponseBody(response: Response) {
  const contentType = response.headers.get('content-type') ?? ''
  if (response.status === 204) {
    return null
  }

  if (isJsonResponse(contentType)) {
    try {
      return await response.json()
    } catch {
      return await response.text()
    }
  }

  return await response.text()
}

function getMessageFromBody(body: unknown) {
  if (typeof body === 'object' && body !== null && 'message' in body) {
    const message = (body as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) {
      return message
    }
  }

  if (typeof body === 'string' && body.trim()) {
    return body
  }

  return undefined
}

function createTimeoutSignal(timeoutMs: number) {
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs)
  return {
    signal: controller.signal,
    clear() {
      window.clearTimeout(timeoutId)
    },
  }
}

async function performRequest(
  baseUrl: string,
  path: string,
  method: 'GET' | 'POST',
  params?: Record<string, string | boolean>,
): Promise<ApiRequestResult> {
  const url = new URL(path, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      url.searchParams.set(key, String(value))
    })
  }

  const timeout = createTimeoutSignal(REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(url.toString(), {
      method,
      signal: timeout.signal,
    })

    const body = await readResponseBody(response)
    if (!response.ok) {
      return {
        ok: false,
        httpStatus: response.status,
        body,
        errorType: 'http',
        errorMessage: response.statusText || `HTTP ${response.status}`,
      }
    }

    return {
      ok: true,
      httpStatus: response.status,
      body,
    }
  } catch (error) {
    const message =
      error instanceof DOMException && error.name === 'AbortError'
        ? 'Request timed out.'
        : error instanceof Error
          ? error.message
          : 'Failed to fetch'

    return {
      ok: false,
      body: null,
      errorType: 'network',
      errorMessage: message,
    }
  } finally {
    timeout.clear()
  }
}

export function checkConnection(baseUrl: string) {
  return performRequest(baseUrl, '/api/status', 'GET')
}

function isSuccessfulApiBody(body: unknown) {
  if (typeof body !== 'object' || body === null || !('success' in body)) {
    return true
  }

  return Boolean((body as { success?: unknown }).success)
}

export async function setEnabled(baseUrl: string, enabled: boolean) {
  const result = await performRequest(baseUrl, '/api/enable', 'POST', { enabled })
  if (!result.ok) {
    return result
  }

  if (!isSuccessfulApiBody(result.body)) {
    return {
      ...result,
      ok: false,
      errorType: 'api' as const,
      errorMessage: getMessageFromBody(result.body) ?? 'REQUEST FAILED',
    }
  }

  return result
}

export async function setMode(baseUrl: string, mode: DriveMode) {
  const result = await performRequest(baseUrl, '/api/mode', 'POST', { mode })
  if (!result.ok) {
    return result
  }

  if (!isSuccessfulApiBody(result.body)) {
    return {
      ...result,
      ok: false,
      errorType: 'api' as const,
      errorMessage: getMessageFromBody(result.body) ?? 'REQUEST FAILED',
    }
  }

  return result
}
