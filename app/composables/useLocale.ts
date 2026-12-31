import { messages, type AppLocale } from '#shared/i18n/messages'

export type LocaleParams = Record<string, string | number>

function resolveNestedMessage(source: Record<string, unknown>, path: string): string | null {
  const segments = path.split('.')
  let current: unknown = source

  for (const segment of segments) {
    if (current === null || typeof current !== 'object') {
      return null
    }
    current = (current as Record<string, unknown>)[segment]
  }

  return typeof current === 'string' ? current : null
}

function interpolate(template: string, params?: LocaleParams): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

export function useLocale() {
  const cookie = useCookie<AppLocale>('lum_locale', {
    default: () => 'de',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  })

  const locale = computed<AppLocale>(() => (cookie.value === 'en' ? 'en' : 'de'))

  function setLocale(next: AppLocale) {
    cookie.value = next === 'en' ? 'en' : 'de'
  }

  function toggleLocale() {
    setLocale(locale.value === 'de' ? 'en' : 'de')
  }

  function t(path: string, params?: LocaleParams): string {
    const dict = messages[locale.value] as unknown as Record<string, unknown>
    const resolved = resolveNestedMessage(dict, path)
    if (resolved !== null) {
      return interpolate(resolved, params)
    }
    return path
  }

  function tr<T = string>(de: T, en: T): T {
    return locale.value === 'en' ? en : de
  }

  return {
    locale,
    setLocale,
    toggleLocale,
    t,
    tr,
  }
}
