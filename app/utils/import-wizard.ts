import type {
  ImportCourseItem,
  ImportParseError,
  ImportTargetMode,
} from '../../shared/schemas/import-export'

export const IMPORT_SENTINEL_GLOBAL = '__global__'
export const IMPORT_SENTINEL_NONE = '__none__'
export const IMPORT_SENTINEL_IGNORE = '__ignore__'
export const IMPORT_MAX_FILE_BYTES = 20 * 1024 * 1024

export type ParsedImportItemExtended = Omit<ImportCourseItem, 'className' | 'labels'> & {
  className?: string
  labels?: string[]
}

export interface EditableImportRow extends ParsedImportItemExtended {
  selected: boolean
  overrideCompanyId: string
  overrideLecturerId: string
  overrideTargetMode: string
}

export interface RawParseError {
  file?: string
  sourceFile?: string
  index?: number
  title?: string
  message: string
}

export function normalizeImportParseErrors(
  parseErrors: RawParseError[],
  fallbackSource: string,
): ImportParseError[] {
  return parseErrors.map((err, idx) => ({
    sourceFile: err.sourceFile ?? err.file ?? fallbackSource,
    index: err.index ?? idx,
    ...(err.title ? { title: err.title.slice(0, 200) } : {}),
    message: err.message.slice(0, 1000),
  }))
}

export function buildImportExecutePayload(params: {
  rows: EditableImportRow[]
  globalTargetMode: ImportTargetMode
  globalCompanyId: string
  globalLecturerId: string
  autoCreateCompanies: boolean
  autoCreateCompanyAccounts: boolean
  autoCreateLecturers: boolean
  skipDuplicates: boolean
  initialParseErrors: ImportParseError[]
  isCompany: boolean
  isManagement: boolean
  userCompanyId: string | null | undefined
}) {
  const ignoreFileLecturers = params.globalLecturerId === IMPORT_SENTINEL_IGNORE
  return {
    globalTargetMode: params.globalTargetMode,
    globalCompanyId: params.isCompany
      ? (params.userCompanyId ?? null)
      : params.globalCompanyId === IMPORT_SENTINEL_NONE
        ? null
        : params.globalCompanyId,
    globalLecturerId:
      params.isCompany || params.globalLecturerId === IMPORT_SENTINEL_NONE || ignoreFileLecturers
        ? undefined
        : params.globalLecturerId,
    ignoreFileLecturers,
    autoCreateCompanies: params.isManagement ? params.autoCreateCompanies : false,
    autoCreateCompanyAccounts: params.isManagement ? params.autoCreateCompanyAccounts : false,
    autoCreateLecturers: params.isManagement ? params.autoCreateLecturers : false,
    skipDuplicates: params.skipDuplicates,
    continueOnError: true,
    initialParseErrors: params.initialParseErrors,
    items: params.rows.map((row) => ({
      clientKey: row.clientKey,
      sourceFile: row.sourceFile,
      courseCode: row.courseCode,
      title: row.title,
      description: row.description,
      ...(row.className !== undefined ? { className: row.className } : {}),
      ...(Array.isArray(row.labels) ? { labels: row.labels } : {}),
      companyCode: row.companyCode,
      companyName: row.companyName,
      companyId: row.companyId,
      companyContactPerson: row.companyContactPerson,
      companyContactEmail: row.companyContactEmail,
      companyPhone: row.companyPhone,
      companyAddress: row.companyAddress,
      companyDefaultHasCredentials: row.companyDefaultHasCredentials,
      companyDefaultPayoutMode: row.companyDefaultPayoutMode,
      companyDefaultPayoutValue: row.companyDefaultPayoutValue,
      companyDefaultSeniorPayoutValue: row.companyDefaultSeniorPayoutValue,
      lecturerEmail: row.lecturerEmail,
      lecturerName: row.lecturerName,
      lecturerId: row.lecturerId,
      lecturerRole: row.lecturerRole,
      lecturerPhone: row.lecturerPhone,
      lecturerBio: row.lecturerBio,
      lecturerSkills: row.lecturerSkills,
      lecturerProfilePayoutMode: row.lecturerProfilePayoutMode,
      lecturerProfilePayoutValue: row.lecturerProfilePayoutValue,
      requiresExam: row.requiresExam,
      requiresCertification: row.requiresCertification,
      accessType: row.accessType,
      credentialsProvided: row.credentialsProvided,
      meetingLink: row.meetingLink,
      companyPriceCents: row.companyPriceCents,
      currency: row.currency,
      claimMode: row.claimMode,
      freeCancellationUntil: row.freeCancellationUntil,
      clientBillingStatus: row.clientBillingStatus,
      cancellationBilling: row.cancellationBilling,
      deliveryNote: row.deliveryNote,
      lecturerPayoutMode: row.lecturerPayoutMode,
      lecturerPayoutValue: row.lecturerPayoutValue,
      seniorLecturerPayoutValue: row.seniorLecturerPayoutValue,
      internalNotes: row.internalNotes,
      sessions: row.sessions,
      targetMode: row.targetMode,
      selected: row.selected,
      overrideCompanyId:
        params.isCompany || row.overrideCompanyId === IMPORT_SENTINEL_GLOBAL
          ? undefined
          : row.overrideCompanyId === IMPORT_SENTINEL_NONE
            ? null
            : row.overrideCompanyId,
      overrideLecturerId:
        params.isCompany || row.overrideLecturerId === IMPORT_SENTINEL_GLOBAL
          ? undefined
          : row.overrideLecturerId === IMPORT_SENTINEL_NONE
            ? null
            : row.overrideLecturerId,
      overrideTargetMode:
        row.overrideTargetMode === IMPORT_SENTINEL_GLOBAL
          ? undefined
          : (row.overrideTargetMode as ImportTargetMode),
    })),
  }
}
