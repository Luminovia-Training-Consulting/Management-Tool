import { de } from './de'
import { en } from './en'

export type AppLocale = 'de' | 'en'

export const messages = {
  de,
  en,
} as const
