import { IMPORT_EXPORT_SCHEMA_VERSION } from '../../../shared/schemas/import-export'
import { createZipArchive } from '../../../shared/utils/zip'
import { handleApiError, requireActor } from '../../utils/api'

const SAMPLE_COURSES = [
  {
    file: 'courses/course-1.json',
    payload: {
      schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
      entity: 'course',
      courseCode: 'SAMPLE-2027-01',
      title: 'TypeScript & Nuxt 4 Architektur',
      description:
        'Praxis-Workshop zu Nuxt 4, Tailwind CSS v4, Drizzle ORM und sicheren Bun-SQLite-Workflows.',
      requiresExam: true,
      requiresCertification: true,
      accessType: 'meeting_link',
      credentialsProvided: false,
      meetingLink: 'https://meet.luminovia.example/sample-ts-nuxt4',
      companyPriceCents: 420000,
      lecturerPayoutMode: 'auto',
      internalNotes: '',
      sessions: [
        {
          startDate: '2027-06-08',
          endDate: '2027-06-09',
          startTime: '09:00',
          endTime: '16:30',
          label: 'Tag 1 & 2: Grundlagen und Architektur',
        },
        {
          startDate: '2027-06-15',
          endDate: '2027-06-15',
          startTime: '09:00',
          endTime: '15:00',
          label: 'Tag 3: Praxisprojekt & Prüfung',
        },
      ],
    },
  },
  {
    file: 'courses/course-2.json',
    payload: {
      schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
      entity: 'course',
      courseCode: 'SAMPLE-2027-02',
      title: 'Cloud Security & Zero-Trust Operations',
      description:
        'Intensivtraining zu Identitätsmanagement, Netzwerksegmentierung und Incident-Response-Prozessen.',
      requiresExam: false,
      requiresCertification: true,
      accessType: 'company_credentials',
      credentialsProvided: true,
      meetingLink: null,
      companyPriceCents: 360000,
      lecturerPayoutMode: 'auto',
      internalNotes: '',
      sessions: [
        {
          startDate: '2027-06-22',
          endDate: '2027-06-24',
          startTime: '09:00',
          endTime: '17:00',
          label: 'Compact Bootcamp (3 Tage)',
        },
      ],
    },
  },
  {
    file: 'courses/course-3.json',
    payload: {
      schemaVersion: IMPORT_EXPORT_SCHEMA_VERSION,
      entity: 'course',
      courseCode: 'SAMPLE-2027-03',
      title: 'Applied AI Engineering & RAG Pipelines',
      description:
        'Hands-on-Seminar zu Embeddings, Evaluierung, Guardrails und produktionsreifem Deployment.',
      requiresExam: true,
      requiresCertification: false,
      accessType: 'meeting_link',
      credentialsProvided: false,
      meetingLink: 'https://meet.luminovia.example/sample-ai-rag',
      companyPriceCents: 510000,
      lecturerPayoutMode: 'auto',
      internalNotes: '',
      sessions: [
        {
          startDate: '2027-07-06',
          endDate: '2027-07-08',
          startTime: '09:30',
          endTime: '16:30',
          label: 'Modul 1–3: Retrieval & Evaluation',
        },
      ],
    },
  },
]

export default defineEventHandler(async (event) => {
  try {
    await requireActor(event)
    const zip = createZipArchive(
      SAMPLE_COURSES.map((entry) => ({
        name: entry.file,
        data: JSON.stringify(entry.payload, null, 2),
      })),
    )

    setResponseHeader(event, 'Content-Type', 'application/zip')
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
    setResponseHeader(
      event,
      'Content-Disposition',
      'attachment; filename="luminovia-sample-courses.zip"',
    )
    return new Uint8Array(zip)
  } catch (error) {
    handleApiError(error)
  }
})
