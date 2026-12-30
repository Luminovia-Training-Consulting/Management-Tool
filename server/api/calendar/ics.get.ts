import ical from 'ical-generator'
import { BERLIN_TIMEZONE } from '../../../shared/utils/dates'
import { findUserByIcsToken, listCoursesForIcs } from '../../dao/users.dao'
import { handleApiError, requireActor } from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const query = getQuery(event)
    const token = typeof query.token === 'string' ? query.token.trim() : ''

    const user = token ? findUserByIcsToken(token) : await requireActor(event)
    if (!user) {
      throw createError({
        statusCode: 401,
        statusMessage: 'Invalid calendar token',
      })
    }

    const courses = listCoursesForIcs(user)
    const calendar = ical({
      name: 'Luminovia Schedule',
      timezone: BERLIN_TIMEZONE,
    })

    for (const course of courses) {
      for (const session of course.sessions) {
        const startTime = session.startTime || '09:00'
        const endTime = session.endTime || '17:00'
        const descLines = [
          `Kurs: ${course.title} (${course.courseCode})`,
          `Unternehmen: ${course.companyName}`,
          `Status: ${course.status}`,
        ]
        if (course.accessType === 'meeting_link' && course.meetingLink) {
          descLines.push(`Meeting-Link: ${course.meetingLink}`)
        }
        if (course.description) {
          descLines.push('', course.description)
        }

        calendar.createEvent({
          id: `${course.id}-${session.id}`,
          start: `${session.startDate}T${startTime}:00`,
          end: `${session.endDate}T${endTime}:00`,
          timezone: BERLIN_TIMEZONE,
          summary: `[${course.courseCode}] ${course.title}${session.label ? ` — ${session.label}` : ''}`,
          description: descLines.join('\n'),
          location: course.companyName,
          url:
            course.accessType === 'meeting_link' && course.meetingLink
              ? course.meetingLink
              : undefined,
        })
      }
    }

    setResponseHeader(event, 'Content-Type', 'text/calendar; charset=utf-8')
    setResponseHeader(event, 'Content-Disposition', 'attachment; filename="luminovia-schedule.ics"')
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
    return calendar.toString()
  } catch (error) {
    handleApiError(error)
  }
})
