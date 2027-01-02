export type ErrorLocale = 'de' | 'en'

interface ApiErrorIssue {
  path?: Array<string | number>
  message?: string
}

interface ApiErrorShape {
  statusCode?: number
  statusMessage?: string
  message?: string
  data?: {
    statusCode?: number
    statusMessage?: string
    message?: string
    code?: string
    issues?: ApiErrorIssue[]
    fieldErrors?: Record<string, string[] | undefined>
    formErrors?: string[]
    data?: {
      code?: string
      issues?: ApiErrorIssue[]
      fieldErrors?: Record<string, string[] | undefined>
      formErrors?: string[]
    }
  }
}

const CODE_MESSAGES: Record<string, { de: string; en: string }> = {
  CALENDAR_OVERLAP: {
    de: 'Terminüberschneidung: In diesem Zeitraum bist du bereits für einen anderen Kurs eingeplant.',
    en: 'Calendar overlap: You are already assigned to another course during this period.',
  },
  BLACKOUT_CONFLICT: {
    de: 'Sperrzeit-Konflikt: In diesem Zeitraum liegt eine persönliche Sperrzeit (Nicht verfügbar) vor.',
    en: 'Blackout conflict: A personal unavailable period overlaps with these dates.',
  },
  POST_PUBLISH_LOCKED: {
    de: 'Nach der Veröffentlichung können Kurse vom Unternehmen nicht mehr direkt geändert oder gelöscht werden. Bitte reiche einen Änderungsantrag ein.',
    en: 'Published courses are locked for direct company edits or deletions. Please submit a change request.',
  },
  COURSE_ALREADY_CLAIMED: {
    de: 'Dieser Kurs wurde soeben bereits von einem anderen Dozenten übernommen.',
    en: 'This course was just claimed by another lecturer.',
  },
  CLAIM_REQUIRES_APPLICATION: {
    de: 'Dieser Kurs nutzt den Bewerbungsmodus. Bitte sende eine 1-Klick-Bewerbung statt Sofort-Übernahme.',
    en: 'This course uses application mode. Please submit a 1-click application instead of instant claim.',
  },
  CANCELLATION_WINDOW_CLOSED: {
    de: 'Die kostenfreie Stornofrist für diesen Kurs ist bereits abgelaufen.',
    en: 'The free cancellation window for this course has already closed.',
  },
  DELETE_DEADLINE_PASSED: {
    de: 'Löschfrist überschritten: Ein veröffentlichter oder vergebener Kurs kann nur bis 7 Tage vor Start gelöscht werden.',
    en: 'Delete deadline passed: Published or assigned courses can only be deleted at least 7 days before start.',
  },
  CANCEL_DEADLINE_PASSED: {
    de: 'Absagefrist überschritten: Eine Absage ist nur bis 14 Tage vor Kursstart möglich.',
    en: 'Cancellation deadline passed: Courses can only be cancelled at least 14 days before start.',
  },
  UPDATE_DEADLINE_PASSED: {
    de: 'Änderungsfrist überschritten: Änderungen innerhalb von 7 Tagen vor Kursstart erfordern einen Änderungsantrag.',
    en: 'Update deadline passed: Changes within 7 days before start require a change request.',
  },
  LECTURER_REMOVE_DEADLINE_PASSED: {
    de: 'Weniger als 7 Tage vor Kursstart kann der Dozent nur über einen Änderungsantrag entfernt werden.',
    en: 'Within 7 days before start, removing a lecturer requires a change request.',
  },
  BLOCK_DEADLINE_PASSED: {
    de: 'Dieser Dozent unterrichtet einen Kurs mit Start in weniger als 7 Tagen. Bitte stelle einen Änderungsantrag.',
    en: 'This lecturer is assigned to a course starting within 7 days. Please submit a change request.',
  },
  CHANGE_REQUEST_EXISTS: {
    de: 'Ein identischer Änderungsantrag liegt bereits beim Management zur Prüfung vor.',
    en: 'An identical change request is already pending management review.',
  },
  COURSE_ALREADY_INVOICED: {
    de: 'Für diesen Kurs existiert bereits eine aktive Rechnung.',
    en: 'An active invoice already exists for this course.',
  },
  LECTURER_COURSE_MISMATCH: {
    de: 'Der ausgewählte Kurs ist nicht diesem Dozenten zugewiesen.',
    en: 'The selected course is not assigned to this lecturer.',
  },
  INVALID_FILE_CATEGORY: {
    de: 'Die angehängte Datei hat nicht die passende Kategorie (Rechnung).',
    en: 'The attached file does not have the required category (invoice).',
  },
  EMAIL_EXISTS: {
    de: 'Diese E-Mail-Adresse ist bereits vergeben.',
    en: 'This email address is already in use.',
  },
  COMPANY_REQUIRED: {
    de: 'Für einen Unternehmens-Account muss ein Unternehmen ausgewählt werden.',
    en: 'Please select a company for a company account.',
  },
  ACCOUNT_LOCKED: {
    de: 'Dieses Konto ist gesperrt. Bitte wende dich an das Management.',
    en: 'This account is locked. Please contact management.',
  },
  VALIDATION_ERROR: {
    de: 'Bitte prüfe die markierten Eingaben auf Vollständigkeit und Format.',
    en: 'Please check the entered fields for completeness and valid format.',
  },
  SMTP_SEND_FAILED: {
    de: 'SMTP-Versand fehlgeschlagen. Bitte prüfe Host, Port, Verschlüsselung und Zugangsdaten.',
    en: 'SMTP delivery failed. Please check host, port, encryption, and credentials.',
  },
  SMTP_NOT_CONFIGURED: {
    de: 'Kein SMTP-Server konfiguriert. Bitte trage zuerst einen SMTP-Host ein.',
    en: 'No SMTP server configured. Please enter an SMTP host first.',
  },
  CONFIRMATION_MISMATCH: {
    de: 'Die Bestätigung stimmt nicht exakt mit dem geforderten Text überein.',
    en: 'Confirmation text does not match the required phrase.',
  },
  INVITE_EXPIRED: {
    de: 'Dieser Einladungslink ist ungültig, wurde bereits verwendet oder ist abgelaufen.',
    en: 'This invitation link is invalid, already used, or has expired.',
  },
  INVALID_CURRENT_PASSWORD: {
    de: 'Das aktuelle Passwort ist nicht korrekt.',
    en: 'Your current password is incorrect.',
  },
  CANNOT_DEMOTE_SELF: {
    de: 'Du kannst deinem eigenen Management-Konto nicht die Admin-Rolle entziehen.',
    en: 'You cannot remove the admin role from your own account.',
  },
  CANNOT_DELETE_SELF: {
    de: 'Du kannst dein eigenes angemeldetes Konto nicht löschen.',
    en: 'You cannot delete your own signed-in account.',
  },
  CANNOT_DEACTIVATE_SELF: {
    de: 'Du kannst dein eigenes angemeldetes Konto nicht sperren.',
    en: 'You cannot lock your own signed-in account.',
  },
  FORBIDDEN: {
    de: 'Fehlende Berechtigung für diese Aktion.',
    en: 'You do not have permission to perform this action.',
  },
  UNAUTHORIZED: {
    de: 'Sitzung abgelaufen oder nicht angemeldet. Bitte melde dich erneut an.',
    en: 'Session expired or not signed in. Please sign in again.',
  },
  INVALID_CREDENTIALS: {
    de: 'E-Mail-Adresse oder Passwort ist nicht korrekt.',
    en: 'Invalid email address or password.',
  },
  NOT_FOUND: {
    de: 'Der angeforderte Eintrag wurde nicht gefunden.',
    en: 'The requested record was not found.',
  },
  USER_NOT_FOUND: {
    de: 'Benutzerkonto wurde nicht gefunden.',
    en: 'User account was not found.',
  },
  COMPANY_NOT_FOUND: {
    de: 'Unternehmen wurde nicht gefunden.',
    en: 'Company was not found.',
  },
  COURSE_NOT_FOUND: {
    de: 'Kurs wurde nicht gefunden.',
    en: 'Course was not found.',
  },
  INVOICE_NOT_FOUND: {
    de: 'Rechnung wurde nicht gefunden.',
    en: 'Invoice was not found.',
  },
  FILE_NOT_FOUND: {
    de: 'Datei wurde nicht gefunden.',
    en: 'File was not found.',
  },
  FILE_ATTACHED_TO_INVOICE: {
    de: 'Diese Datei ist mit einer Rechnung verknüpft und kann nur von Admins gelöscht werden.',
    en: 'This file is attached to an invoice and can only be deleted by admins.',
  },
  TICKET_NOT_FOUND: {
    de: 'Support-Ticket wurde nicht gefunden.',
    en: 'Support ticket was not found.',
  },
  LECTURER_BLOCKED: {
    de: 'Du bist für dieses Unternehmen derzeit gesperrt und kannst den Kurs nicht übernehmen.',
    en: 'You are currently blocked by this company and cannot claim this course.',
  },
  COURSE_ALREADY_ASSIGNED: {
    de: 'Dieser Kurs wurde bereits an einen anderen Dozenten vergeben.',
    en: 'This course has already been assigned to another lecturer.',
  },
  DUPLICATE_CODE: {
    de: 'Dieser Code wird bereits verwendet. Bitte wähle einen eindeutigen Code.',
    en: 'This code is already in use. Please choose a unique code.',
  },
  BOOKING_NOT_APPROVED: {
    de: 'Dein Dozentenprofil wurde für die Kursbuchung noch nicht freigeschaltet. Bitte wende dich an das Management.',
    en: 'Your lecturer profile is not yet approved for course bookings. Please contact management.',
  },
  BOOKING_NOT_ENABLED: {
    de: 'Die Kursbuchung ist für dieses Profil derzeit nicht aktiv.',
    en: 'Course booking is currently not enabled for this profile.',
  },
  LOCK_WINDOW_ACTIVE: {
    de: 'Dieser Kurs ist aufgrund eines bevorstehenden Startdatums für Änderungen gesperrt.',
    en: 'This course is locked for edits due to an impending start date.',
  },
  COMPANY_CODE_EXISTS: {
    de: 'Dieses Unternehmenskürzel (Code) ist bereits vergeben.',
    en: 'This company code is already in use.',
  },
  INVALID_PAYOUT_PERCENT: {
    de: 'Der Auszahlungssatz muss zwischen 0 % und 100 % liegen.',
    en: 'Payout percentage must be between 0% and 100%.',
  },
  INVALID_PAYOUT: {
    de: 'Ungültige Honorar- oder Margenberechnung.',
    en: 'Invalid payout or margin calculation.',
  },
  INVALID_SESSION_RANGE: {
    de: 'Ungültiger Terminzeitraum: Das Enddatum muss am oder nach dem Startdatum liegen.',
    en: 'Invalid session date range: End date must be on or after start date.',
  },
  TERMS_REQUIRED: {
    de: 'Die aktuellen AGB bzw. Rahmenbedingungen müssen vor Fortfahren akzeptiert werden.',
    en: 'The terms and conditions must be accepted before continuing.',
  },
  APPLICATION_CLOSED: {
    de: 'Die Bewerbungsphase für diesen Kurs ist bereits beendet.',
    en: 'The application period for this course has ended.',
  },
  APPLICATION_NOT_FOUND: {
    de: 'Die Kursbewerbung wurde nicht gefunden.',
    en: 'Course application was not found.',
  },
  EMPTY_SELECTION: {
    de: 'Keine Einträge für diese Aktion ausgewählt.',
    en: 'No items selected for this action.',
  },
  LABEL_EXISTS: {
    de: 'Ein Label mit dieser Bezeichnung existiert bereits.',
    en: 'A label with this name already exists.',
  },
  LABEL_NOT_FOUND: {
    de: 'Das angeforderte Label wurde nicht gefunden.',
    en: 'The requested label was not found.',
  },
  COURSE_ARCHIVED: {
    de: 'Dieser Kurs ist archiviert und kann nicht mehr bearbeitet werden.',
    en: 'This course is archived and cannot be edited.',
  },
  COURSE_UNAVAILABLE: {
    de: 'Dieser Kurs steht aktuell nicht zur Übernahme zur Verfügung.',
    en: 'This course is currently not available for claim.',
  },
  WIKI_SLUG_CONFLICT: {
    de: 'Ein Wiki-Artikel mit diesem Bezeichner existiert bereits.',
    en: 'A wiki article with this identifier already exists.',
  },
  LECTURER_NOT_FOUND: {
    de: 'Dozentenprofil wurde nicht gefunden.',
    en: 'Lecturer profile was not found.',
  },
  RATE_LIMITED: {
    de: 'Zu viele Anfragen in kurzer Zeit. Bitte warte einen Moment und versuche es erneut.',
    en: 'Too many requests. Please wait a moment and try again.',
  },
  CSRF_BLOCKED: {
    de: 'Sicherheitsprüfung fehlgeschlagen: Anfrage stammt nicht von dieser Domain.',
    en: 'Security check failed: request origin does not match this host.',
  },
  CSRF_REJECTED: {
    de: 'Sicherheitsprüfung fehlgeschlagen: Anfrage stammt nicht von dieser Domain.',
    en: 'Security check failed: request origin does not match this host.',
  },
  PAYLOAD_TOO_LARGE: {
    de: 'Die übermittelte Datei oder Anfrage überschreitet die maximal zulässige Größe.',
    en: 'The uploaded file or request exceeds the maximum allowed size.',
  },
  TEMPLATE_COMPANY_MISMATCH: {
    de: 'Die ausgewählte Kursvorlage gehört zu einem anderen Unternehmen.',
    en: 'The selected course template belongs to a different company.',
  },
  INVALID_FREE_CANCELLATION_DATE: {
    de: 'Das Datum für die kostenfreie Stornierung ist ungültig.',
    en: 'The free cancellation deadline date is invalid.',
  },
  LECTURER_REQUIRED: {
    de: 'Für diesen Kursstatus muss ein Dozent zugewiesen sein.',
    en: 'A lecturer must be assigned for this course status.',
  },
  NON_BILLABLE_COURSE: {
    de: 'Nicht abrechenbare stornierte Kurse können nicht in Rechnung gestellt oder als bezahlt markiert werden.',
    en: 'Non-billable cancelled courses cannot be marked as invoiced or paid.',
  },
  JOB_ALREADY_COMPLETED: {
    de: 'Dieser Versand-Job wurde bereits erfolgreich abgeschlossen.',
    en: 'This outbox job has already been completed.',
  },
  DUPLICATE_INVOICE_NUMBER: {
    de: 'Für diesen Dozenten existiert bereits eine aktive Rechnung mit dieser Rechnungsnummer.',
    en: 'An active invoice with this invoice number already exists for this lecturer.',
  },
  EMAIL_ROLE_CONFLICT: {
    de: 'Diese E-Mail-Adresse gehört bereits zu einem Konto mit anderer Rolle.',
    en: 'This email address already belongs to an account with a different role.',
  },
  NO_CHANGES: {
    de: 'Es wurden keine Änderungen zum Speichern oder Beantragen erkannt.',
    en: 'No actual changes were detected to save or request.',
  },
  LECTURER_MISMATCH: {
    de: 'Der ausgewählte Dozent ist diesem Kurs nicht zugewiesen.',
    en: 'The selected lecturer is not assigned to this course.',
  },
  INVALID_COURSE_STATUS: {
    de: 'Diese Aktion ist im aktuellen Kursstatus nicht zulässig.',
    en: 'This action is not allowed in the current course status.',
  },
  SELF_APPROVAL_FORBIDDEN: {
    de: 'Eigene Rechnungen können nicht selbst freigegeben oder als bezahlt markiert werden.',
    en: 'You cannot approve or mark your own invoice as paid.',
  },
  SELF_EDIT_FORBIDDEN: {
    de: 'Betrag, Währung oder verknüpfter Kurs einer eigenen Rechnung können nicht selbst geändert werden.',
    en: 'You cannot modify amount, currency, or linked course on your own invoice.',
  },
  WIKI_NOT_FOUND: {
    de: 'Der gesuchte Wiki-Artikel wurde nicht gefunden.',
    en: 'The requested wiki article was not found.',
  },
}

const FIELD_LABELS: Record<string, { de: string; en: string }> = {
  email: { de: 'E-Mail', en: 'Email' },
  name: { de: 'Name', en: 'Name' },
  password: { de: 'Passwort', en: 'Password' },
  currentPassword: { de: 'Aktuelles Passwort', en: 'Current password' },
  newPassword: { de: 'Neues Passwort', en: 'New password' },
  title: { de: 'Titel', en: 'Title' },
  subject: { de: 'Betreff', en: 'Subject' },
  body: { de: 'Nachricht', en: 'Message' },
  smtpHost: { de: 'SMTP-Host', en: 'SMTP host' },
  smtpPort: { de: 'SMTP-Port', en: 'SMTP port' },
  smtpFrom: { de: 'Absender-E-Mail', en: 'From email' },
  to: { de: 'Empfänger-E-Mail', en: 'Recipient email' },
  invoiceNumber: { de: 'Rechnungsnummer', en: 'Invoice number' },
  amountCents: { de: 'Betrag', en: 'Amount' },
  dueDate: { de: 'Fälligkeitsdatum', en: 'Due date' },
  courseId: { de: 'Kurs', en: 'Course' },
  companyId: { de: 'Unternehmen', en: 'Company' },
  lecturerId: { de: 'Dozent', en: 'Lecturer' },
  sessions: { de: 'Termine', en: 'Sessions' },
  freeCancellationUntil: { de: 'Kostenfrei stornierbar bis', en: 'Free cancellation until' },
  meetingLink: { de: 'Meeting-Link', en: 'Meeting link' },
  website: { de: 'Website', en: 'Website' },
  stars: { de: 'Sterne', en: 'Stars' },
  comment: { de: 'Kommentar', en: 'Comment' },
  confirmation: { de: 'Bestätigung', en: 'Confirmation' },
}

export function extractApiErrorCode(err: unknown): string | undefined {
  const e = err as ApiErrorShape | null | undefined
  return e?.data?.code ?? e?.data?.data?.code
}

function formatIssueList(issues: ApiErrorIssue[], locale: ErrorLocale): string | null {
  const parts = issues
    .slice(0, 3)
    .map((issue) => {
      const pathKey = issue.path && issue.path.length > 0 ? String(issue.path[0]) : ''
      const label = pathKey ? (FIELD_LABELS[pathKey]?.[locale] ?? pathKey) : ''
      const msg = issue.message?.trim()
      if (label && msg) return `${label}: ${msg}`
      return msg || label
    })
    .filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : null
}

function formatFieldErrors(
  fieldErrors: Record<string, string[] | undefined> | undefined,
  formErrors: string[] | undefined,
  locale: ErrorLocale,
): string | null {
  const parts: string[] = []
  if (Array.isArray(formErrors)) {
    for (const msg of formErrors.slice(0, 2)) {
      if (msg?.trim()) parts.push(msg.trim())
    }
  }
  if (fieldErrors && typeof fieldErrors === 'object') {
    for (const [key, errs] of Object.entries(fieldErrors)) {
      if (parts.length >= 3) break
      const msg = Array.isArray(errs) ? errs.find((m) => m?.trim())?.trim() : undefined
      if (!msg) continue
      const label = FIELD_LABELS[key]?.[locale] ?? key
      parts.push(`${label}: ${msg}`)
    }
  }
  return parts.length > 0 ? parts.slice(0, 3).join(' · ') : null
}

export function formatApiError(err: unknown, locale: ErrorLocale = 'de'): string {
  const e = err as ApiErrorShape | null | undefined
  const code = extractApiErrorCode(err)
  const serverMsg = (e?.data?.message ?? e?.data?.statusMessage ?? '').trim()
  const issues = e?.data?.issues ?? e?.data?.data?.issues
  const fieldErrors = e?.data?.fieldErrors ?? e?.data?.data?.fieldErrors
  const formErrors = e?.data?.formErrors ?? e?.data?.data?.formErrors

  if (code === 'VALIDATION_ERROR') {
    if (Array.isArray(issues) && issues.length > 0) {
      const formatted = formatIssueList(issues, locale)
      if (formatted) return formatted
    }
    const formattedFields = formatFieldErrors(fieldErrors, formErrors, locale)
    if (formattedFields) return formattedFields
  }

  // Keep detailed SMTP diagnosis from server when present.
  if (code === 'SMTP_SEND_FAILED' && serverMsg) {
    return serverMsg
  }

  if (code && CODE_MESSAGES[code]) {
    const mapped = CODE_MESSAGES[code][locale]
    if (code === 'CALENDAR_OVERLAP' && serverMsg && !serverMsg.includes(mapped)) {
      return `${mapped} (${serverMsg})`
    }
    return mapped
  }

  if (Array.isArray(issues) && issues.length > 0) {
    const formatted = formatIssueList(issues, locale)
    if (formatted) return formatted
  }

  const formattedFields = formatFieldErrors(fieldErrors, formErrors, locale)
  if (formattedFields) return formattedFields

  if (serverMsg && !/^fetch failed$/i.test(serverMsg)) {
    return serverMsg
  }

  const status = e?.statusCode ?? e?.data?.statusCode
  if (status === 401) {
    return (
      CODE_MESSAGES.UNAUTHORIZED?.[locale] ??
      (locale === 'en' ? 'Authentication required.' : 'Bitte melde dich an.')
    )
  }
  if (status === 403) {
    return (
      CODE_MESSAGES.FORBIDDEN?.[locale] ??
      (locale === 'en' ? 'Access denied.' : 'Zugriff verweigert.')
    )
  }
  if (status === 404) {
    return CODE_MESSAGES.NOT_FOUND?.[locale] ?? (locale === 'en' ? 'Not found.' : 'Nicht gefunden.')
  }
  if (status && status >= 500) {
    return locale === 'en'
      ? 'A server error occurred. Please try again in a moment.'
      : 'Ein Serverfehler ist aufgetreten. Bitte versuche es gleich erneut.'
  }

  if (e?.statusMessage?.trim()) return e.statusMessage.trim()
  if (e?.message?.trim() && !/^\[[A-Z]+\]/.test(e.message.trim())) return e.message.trim()

  return locale === 'en'
    ? 'The request could not be completed. Please try again.'
    : 'Die Anfrage konnte nicht verarbeitet werden. Bitte versuche es erneut.'
}
