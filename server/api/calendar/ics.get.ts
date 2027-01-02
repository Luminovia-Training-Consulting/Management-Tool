import ical from 'ical-generator'
import { addBerlinDays, BERLIN_TIMEZONE, countInclusiveDays } from '../../../shared/utils/dates'
import { findUserByIcsToken, listCalendarEvents, listCoursesForIcs } from '../../dao/calendar.dao'
import {
  assertRateLimit,
  getRateLimitClientIp,
  handleApiError,
  recordRateLimitFailure,
  requireActor,
} from '../../utils/api'

export default defineEventHandler(async (event) => {
  try {
    const query = getQuery(event)
    if (Array.isArray(query.token)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid calendar token parameter' })
    }
    const token = typeof query.token === 'string' ? query.token.trim() : ''
    const rateKey = `ics-token:${getRateLimitClientIp(event)}`
    if (token) {
      assertRateLimit(rateKey, 20, 10 * 60 * 1000)
    }

    const user = token ? findUserByIcsToken(token) : await requireActor(event)
    if (!user) {
      if (token) recordRateLimitFailure(rateKey)
      throw createError({
        statusCode: 401,
        statusMessage: 'Invalid calendar token',
      })
    }

    const courses = listCoursesForIcs(user)
    const personalEvents = listCalendarEvents(user)
    const calendar = ical({
      name: 'Luminovia CMS',
      timezone: BERLIN_TIMEZONE,
    })

    const safeMeetingLink = (raw?: string | null): string | undefined => {
      if (!raw || /[\r\n]/.test(raw)) return undefined
      try {
        const parsed = new URL(raw.trim())
        return parsed.protocol === 'https:' || parsed.protocol === 'http:'
          ? parsed.toString()
          : undefined
      } catch {
        return undefined
      }
    }

    for (const course of courses) {
      const meetingUrl =
        course.accessType === 'meeting_link' ? safeMeetingLink(course.meetingLink) : undefined
      for (const session of course.sessions) {
        const startTime = session.startTime || '09:00'
        const endTime = session.endTime || '17:00'
        const descLines = [
          `Kurs: ${course.title} (${course.courseCode})`,
          `Unternehmen: ${course.companyName}`,
          `Status: ${course.status}`,
        ]
        if (meetingUrl) {
          descLines.push(`Meeting-Link: ${meetingUrl}`)
        }
        if (course.description) {
          descLines.push('', course.description)
        }
        const description = descLines.join('\n')
        const location = course.companyName

        const totalDays = Math.min(countInclusiveDays(session.startDate, session.endDate), 90)
        if (totalDays <= 1 || endTime <= startTime) {
          calendar.createEvent({
            id: `${course.id}-${session.id}`,
            start: `${session.startDate}T${startTime}:00`,
            end: `${session.endDate}T${endTime}:00`,
            timezone: BERLIN_TIMEZONE,
            summary: `[${course.courseCode}] ${course.title}${session.label ? ` — ${session.label}` : ''}`,
            description,
            location,
            url: meetingUrl,
          })
        } else {
          for (let i = 0; i < totalDays; i++) {
            const ymd = addBerlinDays(session.startDate, i)
            calendar.createEvent({
              id: `${course.id}-${session.id}-d${i + 1}`,
              start: `${ymd}T${startTime}:00`,
              end: `${ymd}T${endTime}:00`,
              timezone: BERLIN_TIMEZONE,
              summary: `[${course.courseCode}] ${course.title}${session.label ? ` — ${session.label}` : ''} (Tag ${i + 1}/${totalDays})`,
              description,
              location,
              url: meetingUrl,
            })
          }
        }
      }
    }

    for (const ev of personalEvents) {
      const startTime = ev.startTime || '09:00'
      const endTime = ev.endTime || '10:00'
      const totalDays = Math.min(countInclusiveDays(ev.startDate, ev.endDate), 90)
      if (totalDays <= 1 || endTime <= startTime) {
        calendar.createEvent({
          id: `calendar-event-${ev.id}`,
          start: `${ev.startDate}T${startTime}:00`,
          end: `${ev.endDate}T${endTime}:00`,
          timezone: BERLIN_TIMEZONE,
          summary: ev.isBlackout ? `[Sperrzeit] ${ev.title}` : ev.title,
          description: ev.description || undefined,
        })
      } else {
        for (let i = 0; i < totalDays; i++) {
          const ymd = addBerlinDays(ev.startDate, i)
          calendar.createEvent({
            id: `calendar-event-${ev.id}-d${i + 1}`,
            start: `${ymd}T${startTime}:00`,
            end: `${ymd}T${endTime}:00`,
            timezone: BERLIN_TIMEZONE,
            summary: `${ev.isBlackout ? `[Sperrzeit] ${ev.title}` : ev.title} (Tag ${i + 1}/${totalDays})`,
            description: ev.description || undefined,
          })
        }
      }
    }

    setResponseHeader(event, 'Content-Type', 'text/calendar; charset=utf-8')
    setResponseHeader(event, 'Content-Disposition', 'attachment; filename="luminovia-schedule.ics"')
    setResponseHeader(event, 'Cache-Control', 'private, no-store, max-age=0')
    setResponseHeader(event, 'X-Robots-Tag', 'noindex, nofollow')
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
    return calendar.toString()
  } catch (error) {
    handleApiError(error)
  }
})
