import { getCourseById } from '../../../dao/courses.dao'
import { createTemplate } from '../../../dao/templates.dao'
import { handleApiError, requireActor, requireRouteParam } from '../../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const actor = await requireActor(event)
    if (actor.role === 'lecturer') {
      throw createError({
        statusCode: 403,
        statusMessage: 'Lecturers cannot save courses as templates',
      })
    }

    const id = requireRouteParam(event, 'id')
    const course = getCourseById(actor, id)
    const created = createTemplate(actor, {
      companyId: course.companyId,
      title: course.title,
      description: course.description,
      requiresExam: course.requiresExam,
      requiresCertification: course.requiresCertification,
      accessType: course.accessType,
      credentialsProvided: course.credentialsProvided,
      meetingLink: course.meetingLink,
      companyPriceCents: course.companyPriceCents ?? 0,
      lecturerPayoutOverrideMode:
        actor.role === 'admin' ? (course.lecturerPayoutMode ?? 'auto') : 'auto',
      lecturerPayoutOverrideValue:
        actor.role === 'admin' ? (course.lecturerPayoutValue ?? null) : null,
      defaultSessions: course.sessions.map((s) => ({
        startDate: s.startDate,
        endDate: s.endDate,
        startTime: s.startTime,
        endTime: s.endTime,
        label: s.label,
      })),
      internalNotes: actor.role === 'admin' ? (course.internalNotes ?? '') : '',
    })

    setResponseStatus(event, 201)
    return created
  } catch (error) {
    handleApiError(error)
  }
})
