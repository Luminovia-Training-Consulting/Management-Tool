import { DaoError } from '../../dao/audit.dao'
import { exportMonthlyAccountingPackage } from '../../dao/finance.dao'
import { handleApiError, requireManagementActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireManagementActor(event)
    const query = getQuery(event)
    const rawMonth = typeof query.month === 'string' ? query.month.trim() : undefined
    if (rawMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth)) {
      throw new DaoError(400, 'INVALID_MONTH', 'Month query must match YYYY-MM (01-12)')
    }
    const month = rawMonth || undefined

    const pkg = exportMonthlyAccountingPackage(actor, month)
    setHeader(event, 'Content-Type', 'application/zip')
    setHeader(event, 'Content-Disposition', `attachment; filename="${pkg.filename}"`)
    setHeader(event, 'X-Luminovia-Invoices-Count', String(pkg.invoiceCount))
    setHeader(event, 'X-Luminovia-Courses-Count', String(pkg.courseCount))
    setHeader(event, 'X-Luminovia-Files-Count', String(pkg.attachedFilesCount))
    return Buffer.from(pkg.data)
  } catch (error) {
    handleApiError(error)
  }
})
