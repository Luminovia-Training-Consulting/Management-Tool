import { buildOpenApiSpec } from '../utils/openapi'

export { buildOpenApiSpec }

export default defineEventHandler((event) => {
  setResponseHeader(event, 'Content-Type', 'application/json; charset=utf-8')
  return buildOpenApiSpec()
})
