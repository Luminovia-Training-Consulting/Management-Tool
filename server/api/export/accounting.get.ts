import { DaoError } from '../../dao/audit.dao'
import { exportMonthlyAccountingPackage } from '../../dao/finance.dao'
import { handleApiError, requireManagementActor } from '../../utils/api'
import { getOrRefreshExchangeRates } from '../../utils/fx-rates'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const query = getQuery(event)
    const rawMonth = typeof query.month === 'string' ? query.month.trim() : undefined
    if (rawMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth)) {
      throw new DaoError(400, 'INVALID_MONTH', 'Month query must match YYYY-MM (01-12)')
    }
    const month = rawMonth || undefined

    await getOrRefreshExchangeRates()
    const pkg = exportMonthlyAccountingPackage(actor, month)
    setResponseHeader(event, 'Content-Type', 'application/zip')
    setResponseHeader(event, 'Content-Disposition', `attachment; filename="${pkg.filename}"`)
    setResponseHeader(event, 'Cache-Control', 'private, no-store, max-age=0')
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
    setResponseHeader(event, 'X-Luminovia-Invoices-Count', String(pkg.invoiceCount))
    setResponseHeader(event, 'X-Luminovia-Courses-Count', String(pkg.courseCount))
    setResponseHeader(event, 'X-Luminovia-Files-Count', String(pkg.attachedFilesCount))
    return Buffer.from(pkg.data)
  } catch (error) {
    handleApiError(error)
  }
})
