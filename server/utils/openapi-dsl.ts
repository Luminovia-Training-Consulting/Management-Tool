import type { JsonObj } from './openapi-schemas'

export const S: JsonObj = { type: 'string' }
export const I: JsonObj = { type: 'integer' }
export const B: JsonObj = { type: 'boolean' }
export const NS: JsonObj = { type: ['string', 'null'] }
export const DATE: JsonObj = { type: 'string', format: 'date' }
export const NDATE: JsonObj = { type: ['string', 'null'], format: 'date' }
export const E = (vals: readonly string[]): JsonObj => ({ type: 'string', enum: [...vals] })
export const EM: JsonObj = { type: 'string', format: 'email' }
export const DT: JsonObj = { type: 'string', format: 'date-time' }
export const obj = (properties: JsonObj): JsonObj => ({ type: 'object', properties })
export const str = (minLength: number, maxLength: number): JsonObj => ({
  type: 'string',
  minLength,
  maxLength,
})
export const intRange = (minimum: number, maximum?: number): JsonObj => ({
  type: 'integer',
  minimum,
  ...(maximum !== undefined ? { maximum } : {}),
})
export const ok200 = (desc: string, schema?: JsonObj): [string, string, JsonObj?] => [
  '200',
  desc,
  schema,
]
export const ok201 = (desc: string, schema?: JsonObj): [string, string, JsonObj?] => [
  '201',
  desc,
  schema,
]
