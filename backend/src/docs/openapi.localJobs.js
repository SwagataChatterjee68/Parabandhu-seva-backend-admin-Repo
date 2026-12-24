// OpenAPI paths, tags and schemas for the mobile app Local Jobs API (/api/jobs),
// in-app notifications (/api/notifications) and the admin Government notices /
// job applications endpoints. Merged into the main spec by src/docs/openapi.js.

const uuidParam = (name, description) => ({ name, in: 'path', required: true, schema: { type: 'string', format: 'uuid' }, ...(description ? { description } : {}) });
const idParam = (name, description) => ({ name, in: 'path', required: true, schema: { type: 'integer', minimum: 1 }, ...(description ? { description } : {}) });
const q = (name, schema, description) => ({ name, in: 'query', required: false, schema, ...(description ? { description } : {}) });
const pageParams = [q('page', { type: 'integer', minimum: 1, default: 1 }), q('pageSize', { type: 'integer', minimum: 1, maximum: 100, default: 20 })];
const jsonBody = (ref, required = true) => ({ required, content: { 'application/json': { schema: { $ref: `#/components/schemas/${ref}` } } } });
const okJson = (description, example) => ({ description, content: { 'application/json': { ...(example ? { example } : {}) } } });

const JOB_TYPES = ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'TEMPORARY', 'INTERNSHIP'];
const WORKPLACE_TYPES = ['ONSITE', 'REMOTE', 'HYBRID'];
const SALARY_PERIODS = ['HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
const APPLICATION_STATUSES = ['APPLIED', 'SHORTLISTED', 'INTERVIEW', 'SELECTED', 'REJECTED', 'WITHDRAWN'];
const NOTICE_TYPES = ['RECRUITMENT', 'ADMIT_CARD', 'RESULT', 'EXAM_DATE', 'SYLLABUS', 'ANSWER_KEY', 'OTHER'];
const JOB_CATEGORY_ICONS = [
  'reception', 'sales', 'teaching', 'technical', 'healthcare', 'skilled', 'it-computer', 'other',
  'driver', 'delivery', 'domestic-help', 'cook', 'security', 'electrician', 'plumber', 'carpenter',
  'painter', 'mechanic', 'office', 'data-entry', 'beautician', 'tailor', 'construction', 'cleaning',
];

const buildLocalJobsDocs = ({ errorRef, commonAuthErrors, activeRoleHeaderParam }) => {
  const seekerAuth = {
    security: [{ AppBearerAuth: [] }],
    parameters: [activeRoleHeaderParam],
  };
  const err403Role = errorRef('The account does not hold the required role', { success: false, message: 'This action requires one of these roles: CUSTOMER, JOB_SEEKER', code: 'ROLE_REQUIRED' });
  const err403Employer = errorRef('Not an approved employer (ask with POST /api/users/me/role-requests, roleKey EMPLOYER)', { success: false, message: 'This action requires one of these roles: EMPLOYER', code: 'ROLE_REQUIRED' });
  const err404Job = errorRef('Job not found', { success: false, message: 'Job not found', code: 'JOB_NOT_FOUND' });
  const err400 = errorRef('Validation error');
  const appOp = (tag, summary, { description, params = [], body, responses, roles = 'seeker' }) => ({
    tags: [tag],
    summary,
    ...(description ? { description } : {}),
    security: [{ AppBearerAuth: [] }],
    parameters: [...params, activeRoleHeaderParam],
    ...(body ? { requestBody: body } : {}),
    responses: {
      ...responses,
      400: responses[400] || err400,
      ...commonAuthErrors,
      403: roles === 'any' ? errorRef('Selected role not granted') : roles === 'poster' ? err403Employer : err403Role,
    },
  });
  const publicOp = (summary, { description, params = [], responses }) => ({
    tags: ['App Local Jobs'],
    summary,
    ...(description ? { description } : {}),
    security: [],
    parameters: params,
    responses: { ...responses, 400: err400 },
  });
  const adminOp = (tag, summary, { params = [], body, responses }) => ({
    tags: [tag],
    summary,
    security: [{ AdminBearerAuth: [] }],
    parameters: params,
    ...(body ? { requestBody: body } : {}),
    responses: { ...responses, 400: err400, ...commonAuthErrors, 403: errorRef('Missing jobs.manage permission') },
  });

  const tags = [
    {
      name: 'App Local Jobs',
      description: [
        'Mobile app Local Jobs (Find jobs, job details, Popular job categories). Public, no login.',
        'Only PUBLISHED jobs are shown; lists hide jobs whose application deadline has passed.',
        "Lists and details never contain the employer's contact details: the applicant receives them after applying.",
      ].join('\n\n'),
    },
    {
      name: 'App Job Applications',
      description:
        'Apply, My applications, withdraw, saved jobs, my status for a job. App login with an ACTIVE `CUSTOMER` or `JOB_SEEKER` role. One application per user and job; a WITHDRAWN application can be sent again.',
    },
    {
      name: 'App Job Alerts',
      description:
        'Job alerts (category, keyword, city, job type; at least one). When an admin publishes a matching job for the first time, the user gets an in-app notification (`JOB_ALERT_MATCH`). Up to 10 alerts per user. Login with `CUSTOMER` or `JOB_SEEKER`.',
    },
    {
      name: 'App Posted Jobs',
      description:
        "Post a job from the app. Requires an ACTIVE (admin-approved) `EMPLOYER` role: the customer asks for it with `POST /api/users/me/role-requests`. The job is linked to the employer profile. Every posted job waits for admin approval (PENDING_APPROVAL); editing a PUBLISHED or REJECTED job sends it back for approval. The poster sees applicants' name, phone, email, message and resume link and moves them to SHORTLISTED / INTERVIEW / SELECTED / REJECTED (the applicant is notified).",
    },
    {
      name: 'App Government Jobs',
      description:
        'Government Jobs & Exams notices (Public). Tabs: ALL, CENTRAL, STATE (default West Bengal), EXAM_UPDATES (admit card, result, exam date, syllabus, answer key). Bottom buttons: `type=ADMIT_CARD`, `type=RESULT`, `type=EXAM_DATE&upcoming=true`, `type=SYLLABUS`.',
    },
    { name: 'Notifications', description: "The signed-in app user's in-app notifications (any role)." },
    { name: 'Admin Government Jobs', description: 'Admin management of Government Jobs & Exams notices (`govt_job_notices`). Requires `jobs.manage`.' },
  ];

  const money = { type: 'string', nullable: true, example: '12000.00' };
  const schemas = {
    AppJobCategory: {
      type: 'object',
      properties: {
        id: { type: 'integer', example: 2 },
        name: { type: 'string', example: 'Sales / Retail' },
        slug: { type: 'string', example: 'sales-retail' },
        icon: { type: 'string', nullable: true, enum: [...JOB_CATEGORY_ICONS, null], example: 'sales', description: 'Icon key; the app maps it to its own icon' },
        description: { type: 'string', nullable: true },
        jobCount: { type: 'integer', example: 5, description: 'Open published jobs in this category' },
      },
    },
    AppJobCard: {
      type: 'object',
      properties: {
        publicId: { type: 'string', format: 'uuid' },
        title: { type: 'string', example: 'Sales staff for grocery shop' },
        companyName: { type: 'string', nullable: true, example: 'Maa Tara Stores' },
        category: { type: 'object', nullable: true, properties: { id: { type: 'integer' }, name: { type: 'string' }, slug: { type: 'string' }, icon: { type: 'string', nullable: true } } },
        jobType: { type: 'string', enum: JOB_TYPES },
        workplaceType: { type: 'string', enum: WORKPLACE_TYPES },
        vacancies: { type: 'integer', example: 2 },
        minExperienceYears: { type: 'integer', nullable: true },
        salaryMin: money,
        salaryMax: money,
        salaryPeriod: { type: 'string', enum: SALARY_PERIODS },
        currency: { type: 'string', example: 'INR' },
        locality: { type: 'string', nullable: true, example: 'Salt Lake' },
        city: { type: 'string', nullable: true, example: 'Kolkata' },
        state: { type: 'string', nullable: true, example: 'West Bengal' },
        pincode: { type: 'string', nullable: true, example: '700091' },
        applicationDeadline: { type: 'string', format: 'date', nullable: true },
        publishedAt: { type: 'string', format: 'date-time', nullable: true },
        descriptionPreview: { type: 'string', description: 'First 160 characters of the description' },
      },
    },
    AppJobDetail: {
      allOf: [
        { $ref: '#/components/schemas/AppJobCard' },
        {
          type: 'object',
          properties: {
            description: { type: 'string' },
            address: { type: 'string', nullable: true },
            acceptingApplications: { type: 'boolean', description: 'false when the deadline has passed' },
          },
        },
      ],
    },
    AppJobContact: {
      type: 'object',
      properties: {
        companyName: { type: 'string', nullable: true },
        contactName: { type: 'string', nullable: true },
        contactPhone: { type: 'string', nullable: true, example: '+919876543210' },
        contactEmail: { type: 'string', nullable: true },
      },
    },
    AppJobApplication: {
      type: 'object',
      properties: {
        id: { type: 'integer', example: 70 },
        status: { type: 'string', enum: APPLICATION_STATUSES },
        coverLetter: { type: 'string', nullable: true },
        resumeUrl: { type: 'string', nullable: true },
        appliedAt: { type: 'string', format: 'date-time' },
        canWithdraw: { type: 'boolean' },
        job: { $ref: '#/components/schemas/AppJobCard' },
        contact: { $ref: '#/components/schemas/AppJobContact' },
      },
    },
    ApplyJobRequest: {
      type: 'object',
      additionalProperties: false,
      properties: {
        coverLetter: { type: 'string', maxLength: 2000, nullable: true, example: 'I have 2 years of shop experience and can join on Monday.' },
        resumeUrl: { type: 'string', maxLength: 500, nullable: true, example: 'https://example.com/my-cv.pdf' },
      },
    },
    AppJobStatus: {
      type: 'object',
      properties: {
        jobPublicId: { type: 'string', format: 'uuid' },
        jobStatus: { type: 'string' },
        hasApplied: { type: 'boolean' },
        application: { type: 'object', nullable: true, properties: { id: { type: 'integer' }, status: { type: 'string', enum: APPLICATION_STATUSES }, appliedAt: { type: 'string', format: 'date-time' } } },
        isSaved: { type: 'boolean' },
        isOwnJob: { type: 'boolean' },
        canApply: { type: 'boolean' },
        cannotApplyReason: { type: 'string', nullable: true, enum: ['ALREADY_APPLIED', 'JOB_NOT_OPEN', 'JOB_DEADLINE_PASSED', 'OWN_JOB', null] },
        contact: { allOf: [{ $ref: '#/components/schemas/AppJobContact' }], nullable: true },
      },
    },
    JobAlert: {
      type: 'object',
      properties: {
        publicId: { type: 'string', format: 'uuid' },
        category: { type: 'object', nullable: true },
        keyword: { type: 'string', nullable: true },
        city: { type: 'string', nullable: true },
        jobType: { type: 'string', nullable: true, enum: [...JOB_TYPES, null] },
        isActive: { type: 'boolean' },
        lastNotifiedAt: { type: 'string', format: 'date-time', nullable: true },
      },
    },
    JobAlertRequest: {
      type: 'object',
      additionalProperties: false,
      description: 'Create: at least one of categoryId, keyword, city, jobType. Update: any field.',
      properties: {
        categoryId: { type: 'integer', nullable: true, example: 2 },
        keyword: { type: 'string', maxLength: 100, nullable: true, example: 'sales' },
        city: { type: 'string', maxLength: 100, nullable: true, example: 'Kolkata' },
        jobType: { type: 'string', nullable: true, enum: [...JOB_TYPES, null] },
        isActive: { type: 'boolean', default: true },
      },
    },
    PostJobRequest: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'description', 'categoryId', 'jobType'],
      description: 'Give contactPhone or contactEmail. companyName defaults to the employer profile. PATCH accepts any subset.',
      properties: {
        title: { type: 'string', minLength: 3, maxLength: 180, example: 'Cook needed for hotel' },
        description: { type: 'string', minLength: 10, maxLength: 10000 },
        categoryId: { type: 'integer', example: 4 },
        companyName: { type: 'string', minLength: 2, maxLength: 180, example: 'Hotel Sonar' },
        contactName: { type: 'string', nullable: true },
        contactPhone: { type: 'string', nullable: true, example: '9800000000' },
        contactEmail: { type: 'string', nullable: true },
        jobType: { type: 'string', enum: JOB_TYPES },
        workplaceType: { type: 'string', enum: WORKPLACE_TYPES, default: 'ONSITE' },
        vacancies: { type: 'integer', minimum: 1, default: 1 },
        minExperienceYears: { type: 'integer', nullable: true },
        salaryMin: { oneOf: [{ type: 'number' }, { type: 'string' }], nullable: true, example: 9000 },
        salaryMax: { oneOf: [{ type: 'number' }, { type: 'string' }], nullable: true, example: 12000 },
        salaryPeriod: { type: 'string', enum: SALARY_PERIODS, default: 'MONTHLY' },
        currency: { type: 'string', default: 'INR' },
        address: { type: 'string', nullable: true },
        locality: { type: 'string', nullable: true },
        city: { type: 'string', nullable: true },
        state: { type: 'string', nullable: true },
        pincode: { type: 'string', nullable: true, example: '700091' },
        applicationDeadline: { type: 'string', format: 'date', nullable: true },
      },
    },
    AppPostedJob: {
      allOf: [
        { $ref: '#/components/schemas/AppJobDetail' },
        { $ref: '#/components/schemas/AppJobContact' },
        {
          type: 'object',
          properties: {
            status: { type: 'string', enum: ['PENDING_APPROVAL', 'PUBLISHED', 'CLOSED', 'REJECTED'] },
            rejectionReason: { type: 'string', nullable: true },
            applicationCount: { type: 'integer' },
          },
        },
      ],
    },
    JobApplicant: {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        status: { type: 'string', enum: APPLICATION_STATUSES },
        coverLetter: { type: 'string', nullable: true },
        resumeUrl: { type: 'string', nullable: true },
        appliedAt: { type: 'string', format: 'date-time' },
        applicant: {
          type: 'object',
          properties: { publicId: { type: 'string' }, fullName: { type: 'string' }, phone: { type: 'string', nullable: true }, email: { type: 'string', nullable: true }, avatarUrl: { type: 'string', nullable: true } },
        },
      },
    },
    ApplicationStatusRequest: {
      type: 'object',
      additionalProperties: false,
      required: ['status'],
      properties: { status: { type: 'string', enum: ['SHORTLISTED', 'INTERVIEW', 'SELECTED', 'REJECTED'] } },
    },
    GovtJobNotice: {
      type: 'object',
      properties: {
        publicId: { type: 'string', format: 'uuid' },
        title: { type: 'string', example: 'WBPSC Clerkship Examination 2027' },
        organization: { type: 'string', example: 'West Bengal Public Service Commission' },
        scope: { type: 'string', enum: ['CENTRAL', 'STATE'] },
        stateName: { type: 'string', nullable: true, example: 'West Bengal' },
        noticeType: { type: 'string', enum: NOTICE_TYPES },
        summary: { type: 'string', nullable: true },
        details: { type: 'string', nullable: true },
        vacancies: { type: 'integer', nullable: true },
        qualification: { type: 'string', nullable: true },
        applicationStartDate: { type: 'string', format: 'date', nullable: true },
        lastDate: { type: 'string', format: 'date', nullable: true },
        examDate: { type: 'string', format: 'date', nullable: true },
        officialUrl: { type: 'string', nullable: true },
        attachmentUrl: { type: 'string', nullable: true },
        isApplicationOpen: { type: 'boolean' },
        publishedAt: { type: 'string', format: 'date-time', nullable: true },
        status: { type: 'string', enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'], description: 'Admin responses only' },
        notifiedAt: { type: 'string', format: 'date-time', nullable: true, description: 'When the push notification was sent. Admin responses only' },
      },
    },
    GovtJobNoticeRequest: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'organization', 'scope'],
      description: 'stateName is required when scope is STATE. lastDate cannot be before applicationStartDate. PATCH accepts any subset (no status).',
      properties: {
        title: { type: 'string', minLength: 5, maxLength: 255 },
        organization: { type: 'string', minLength: 2, maxLength: 180 },
        scope: { type: 'string', enum: ['CENTRAL', 'STATE'] },
        stateName: { type: 'string', nullable: true },
        noticeType: { type: 'string', enum: NOTICE_TYPES, default: 'RECRUITMENT' },
        summary: { type: 'string', maxLength: 500, nullable: true },
        details: { type: 'string', nullable: true },
        vacancies: { type: 'integer', nullable: true },
        qualification: { type: 'string', nullable: true },
        applicationStartDate: { type: 'string', format: 'date', nullable: true },
        lastDate: { type: 'string', format: 'date', nullable: true },
        examDate: { type: 'string', format: 'date', nullable: true },
        officialUrl: { type: 'string', nullable: true },
        attachmentUrl: { type: 'string', nullable: true },
        status: { type: 'string', enum: ['DRAFT', 'PUBLISHED'], default: 'DRAFT', description: 'Create only' },
      },
    },
    AppNotification: {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        type: {
          type: 'string',
          example: 'JOB_APPLICATION_STATUS',
          description: 'JOB_APPLICATION_RECEIVED, JOB_APPLICATION_STATUS, JOB_APPLICATION_WITHDRAWN, JOB_APPROVED, JOB_REJECTED, JOB_CLOSED, JOB_ALERT_MATCH',
        },
        title: { type: 'string' },
        body: { type: 'string' },
        data: { type: 'object', nullable: true, example: { jobPublicId: '11111111-1111-4111-8111-111111111111', applicationId: 70 } },
        isRead: { type: 'boolean' },
        readAt: { type: 'string', format: 'date-time', nullable: true },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
  };

  const jobId = uuidParam('publicId', 'Job public id');
  const applicationId = idParam('applicationId', 'Application id');
  const T = { jobs: 'App Local Jobs', apps: 'App Job Applications', alerts: 'App Job Alerts', posted: 'App Posted Jobs', govt: 'App Government Jobs', notif: 'Notifications', admin: 'Admin Government Jobs' };

  const paths = {
    '/api/jobs/categories': {
      get: publicOp('Job categories (Popular job categories / See all)', {
        description: 'Active job categories in admin order with icon keys and open job counts. `limit=8` for the home screen; omit for "See all".',
        params: [q('limit', { type: 'integer', minimum: 1, maximum: 100 })],
        responses: { 200: okJson('Job categories', { success: true, message: 'Job categories', data: { items: [{ id: 2, name: 'Sales / Retail', slug: 'sales-retail', icon: 'sales', description: null, jobCount: 5 }], total: 8 } }) },
      }),
    },
    '/api/jobs': {
      get: publicOp('Find jobs (search and filters)', {
        params: [
          q('q', { type: 'string', maxLength: 100 }, 'Job title, company or keyword'),
          q('categoryId', { type: 'integer' }),
          q('category', { type: 'string' }, 'Category slug, e.g. sales-retail'),
          q('city', { type: 'string' }, 'Matches city or locality'),
          q('pincode', { type: 'string', pattern: '^[1-9][0-9]{5}$' }),
          q('jobType', { type: 'string', enum: JOB_TYPES }),
          q('workplaceType', { type: 'string', enum: WORKPLACE_TYPES }),
          q('minSalary', { type: 'number', minimum: 0 }),
          q('sort', { type: 'string', enum: ['newest', 'salary_high', 'deadline'], default: 'newest' }),
          ...pageParams,
        ],
        responses: { 200: okJson('Jobs (items: AppJobCard[], pagination)') },
      }),
    },
    '/api/jobs/{publicId}': {
      get: publicOp('Job details', { params: [jobId], responses: { 200: okJson('Job (data.job: AppJobDetail)'), 404: err404Job } }),
    },
    '/api/jobs/govt-notices': {
      get: {
        ...publicOp('Government Jobs & Exams notices', {
          params: [
            q('tab', { type: 'string', enum: ['ALL', 'CENTRAL', 'STATE', 'EXAM_UPDATES'], default: 'ALL' }),
            q('state', { type: 'string' }, 'State for the STATE tab (default West Bengal)'),
            q('type', { type: 'string', enum: NOTICE_TYPES }),
            q('upcoming', { type: 'string', enum: ['true', 'false'] }, 'true: exam date today or later, soonest first'),
            q('q', { type: 'string' }),
            ...pageParams,
          ],
          responses: { 200: okJson('Notices (items: GovtJobNotice[]). Empty: "No notices right now. They will appear here once published."') },
        }),
        tags: [T.govt],
      },
    },
    '/api/jobs/govt-notices/{publicId}': {
      get: { ...publicOp('Government notice details', { params: [uuidParam('publicId')], responses: { 200: okJson('Notice'), 404: errorRef('Notice not found') } }), tags: [T.govt] },
    },
    '/api/jobs/{publicId}/my-status': {
      get: appOp(T.apps, 'My status for a job (applied? saved? can apply?)', { params: [jobId], responses: { 200: okJson('AppJobStatus'), 404: err404Job } }),
    },
    '/api/jobs/{publicId}/apply': {
      post: appOp(T.apps, 'Apply to a job', {
        description: 'Returns the application with the employer contact. 409: ALREADY_APPLIED, JOB_NOT_OPEN, JOB_DEADLINE_PASSED, OWN_JOB.',
        params: [jobId],
        body: jsonBody('ApplyJobRequest', false),
        responses: {
          201: okJson('Application sent (data.application: AppJobApplication)'),
          404: err404Job,
          409: errorRef('Cannot apply', { success: false, message: 'You have already applied to this job', code: 'ALREADY_APPLIED' }),
        },
      }),
    },
    '/api/jobs/{publicId}/save': {
      post: appOp(T.apps, 'Save a job', { params: [jobId], responses: { 201: okJson('Job saved'), 200: okJson('Job already saved'), 404: err404Job } }),
      delete: appOp(T.apps, 'Remove a saved job', { params: [jobId], responses: { 200: okJson('Job removed from saved jobs'), 404: err404Job } }),
    },
    '/api/jobs/me/applications': {
      get: appOp(T.apps, 'My applications', {
        params: [q('status', { type: 'string', enum: APPLICATION_STATUSES }), ...pageParams],
        responses: { 200: okJson('items: AppJobApplication[], statusCounts, pagination') },
      }),
    },
    '/api/jobs/me/applications/{applicationId}': {
      get: appOp(T.apps, 'One of my applications (with job details and contact)', { params: [applicationId], responses: { 200: okJson('Application'), 404: errorRef('Application not found') } }),
    },
    '/api/jobs/me/applications/{applicationId}/withdraw': {
      post: appOp(T.apps, 'Withdraw my application', {
        params: [applicationId],
        responses: { 200: okJson('Application withdrawn'), 404: errorRef('Application not found'), 409: errorRef('Cannot withdraw (APPLICATION_NOT_WITHDRAWABLE / APPLICATION_ALREADY_WITHDRAWN)') },
      }),
    },
    '/api/jobs/me/saved': {
      get: appOp(T.apps, 'My saved jobs', { params: pageParams, responses: { 200: okJson('items: { savedAt, job }[]') } }),
    },
    '/api/jobs/me/alerts': {
      get: appOp(T.alerts, 'My job alerts', { responses: { 200: okJson('items: JobAlert[], limit') } }),
      post: appOp(T.alerts, 'Create a job alert', {
        body: jsonBody('JobAlertRequest'),
        responses: { 201: okJson('Job alert created'), 409: errorRef('Too many alerts', { success: false, message: 'You can keep up to 10 job alerts. Delete one first.', code: 'JOB_ALERT_LIMIT' }) },
      }),
    },
    '/api/jobs/me/alerts/{alertId}': {
      patch: appOp(T.alerts, 'Update a job alert (or pause it with isActive=false)', {
        params: [uuidParam('alertId')],
        body: jsonBody('JobAlertRequest'),
        responses: { 200: okJson('Job alert updated'), 404: errorRef('Job alert not found') },
      }),
      delete: appOp(T.alerts, 'Delete a job alert', { params: [uuidParam('alertId')], responses: { 200: okJson('Job alert deleted'), 404: errorRef('Job alert not found') } }),
    },
    '/api/jobs/me/posted': {
      post: appOp(T.posted, 'Post a job (goes to admin approval)', {
        roles: 'poster',
        body: jsonBody('PostJobRequest'),
        responses: { 201: okJson('Job submitted. It will be visible after admin approval. (data.job: AppPostedJob)') },
      }),
      get: appOp(T.posted, 'My posted jobs', {
        roles: 'poster',
        params: [q('status', { type: 'string', enum: ['PENDING_APPROVAL', 'PUBLISHED', 'CLOSED', 'REJECTED'] }), ...pageParams],
        responses: { 200: okJson('items: AppPostedJob[], statusCounts, pagination') },
      }),
    },
    '/api/jobs/me/posted/{publicId}': {
      get: appOp(T.posted, 'One of my posted jobs', { roles: 'poster', params: [jobId], responses: { 200: okJson('Posted job'), 404: err404Job } }),
      patch: appOp(T.posted, 'Edit my posted job (published/rejected jobs go back to approval)', {
        roles: 'poster',
        params: [jobId],
        body: jsonBody('PostJobRequest'),
        responses: { 200: okJson('Job updated (data.sentForReview)'), 404: err404Job, 409: errorRef('A closed job cannot be edited (JOB_NOT_EDITABLE)') },
      }),
    },
    '/api/jobs/me/posted/{publicId}/close': {
      post: appOp(T.posted, 'Close my posted job', { roles: 'poster', params: [jobId], responses: { 200: okJson('Job closed'), 404: err404Job, 409: errorRef('Already closed or rejected') } }),
    },
    '/api/jobs/me/posted/{publicId}/applications': {
      get: appOp(T.posted, 'Applicants of my posted job', {
        roles: 'poster',
        params: [jobId, q('status', { type: 'string', enum: APPLICATION_STATUSES }), ...pageParams],
        responses: { 200: okJson('job, items: JobApplicant[], pagination'), 404: err404Job },
      }),
    },
    '/api/jobs/me/posted/{publicId}/applications/{applicationId}': {
      patch: appOp(T.posted, 'Shortlist / interview / select / reject an applicant', {
        roles: 'poster',
        params: [jobId, applicationId],
        body: jsonBody('ApplicationStatusRequest'),
        responses: { 200: okJson('Application status updated'), 404: errorRef('Job or application not found'), 409: errorRef('The applicant has withdrawn (APPLICATION_WITHDRAWN)') },
      }),
    },
    '/api/notifications': {
      get: appOp(T.notif, 'My notifications', {
        roles: 'any',
        params: [q('unread', { type: 'string', enum: ['true', 'false'] }), ...pageParams],
        responses: { 200: okJson('items: AppNotification[], unreadCount, pagination') },
      }),
    },
    '/api/notifications/read-all': {
      post: appOp(T.notif, 'Mark all my notifications as read', { roles: 'any', responses: { 200: okJson('data.updated') } }),
    },
    '/api/notifications/{notificationId}/read': {
      patch: appOp(T.notif, 'Mark one notification as read', {
        roles: 'any',
        params: [idParam('notificationId')],
        responses: { 200: okJson('Notification marked as read'), 404: errorRef('Notification not found') },
      }),
    },
    '/api/admin/jobs/{publicId}/applications': {
      get: {
        ...adminOp('Admin Local Jobs', 'Applicants of a job (requires jobs.manage)', {
          params: [jobId, q('status', { type: 'string', enum: APPLICATION_STATUSES }), ...pageParams],
          responses: { 200: okJson('job, items: JobApplicant[], statusCounts, pagination'), 404: err404Job },
        }),
      },
    },
    '/api/admin/job-applications': {
      get: adminOp('Admin Local Jobs', 'All job applications: who applied, for which job, when (requires jobs.manage)', {
        params: [
          q('q', { type: 'string', maxLength: 100 }, 'Applicant name / phone / email, job title or company'),
          q('status', { type: 'string', enum: APPLICATION_STATUSES }),
          q('jobPublicId', { type: 'string', format: 'uuid' }),
          q('from', { type: 'string', format: 'date' }, 'Applied on or after this day (India time)'),
          q('to', { type: 'string', format: 'date' }, 'Applied on or before this day (India time)'),
          ...pageParams,
        ],
        responses: { 200: okJson('items: JobApplicant[] with job { publicId, title, companyName, status, city, locality, category }, statusCounts, pagination (newest first)') },
      }),
    },
    '/api/admin/govt-notices': {
      get: adminOp(T.admin, 'List government job notices', {
        params: [
          q('q', { type: 'string' }),
          q('status', { type: 'string', enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] }),
          q('scope', { type: 'string', enum: ['CENTRAL', 'STATE'] }),
          q('type', { type: 'string', enum: NOTICE_TYPES }),
          ...pageParams,
        ],
        responses: { 200: okJson('items, pagination, statusCounts') },
      }),
      post: adminOp(T.admin, 'Create a government job notice', { body: jsonBody('GovtJobNoticeRequest'), responses: { 201: okJson('Notice created. Created as PUBLISHED: a push notification goes to all app devices; data.push = { status: SENT | PENDING | SKIPPED | FAILED, reason, message, notifiedAt }, otherwise null') } }),
    },
    '/api/admin/govt-notices/{publicId}/notify': {
      post: adminOp(T.admin, 'Send the push notification of a published notice again after it failed', {
        params: [uuidParam('publicId')],
        responses: { 200: okJson('data: { notice, push }. Already announced: push.status is SKIPPED and nothing is sent'), 404: errorRef('Notice not found'), 409: errorRef('Not published (NOTICE_NOT_PUBLISHED)') },
      }),
    },
    '/api/admin/govt-notices/{publicId}': {
      get: adminOp(T.admin, 'Get a notice', { params: [uuidParam('publicId')], responses: { 200: okJson('Notice'), 404: errorRef('Notice not found') } }),
      patch: adminOp(T.admin, 'Edit a notice', { params: [uuidParam('publicId')], body: jsonBody('GovtJobNoticeRequest'), responses: { 200: okJson('Notice updated'), 404: errorRef('Notice not found') } }),
      delete: adminOp(T.admin, 'Delete a notice', { params: [uuidParam('publicId')], responses: { 200: okJson('Notice deleted'), 404: errorRef('Notice not found') } }),
    },
    '/api/admin/govt-notices/{publicId}/status': {
      patch: adminOp(T.admin, 'Publish, archive or move a notice back to draft', {
        params: [uuidParam('publicId')],
        body: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', additionalProperties: false, required: ['status'], properties: { status: { type: 'string', enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] } } } } },
        },
        responses: { 200: okJson('Notice status changed. The first PUBLISHED also sends the push notification (data.push)'), 404: errorRef('Notice not found'), 409: errorRef('Same status (NOTICE_STATUS_UNCHANGED)') },
      }),
    },
  };

  return { tags, schemas, paths };
};

module.exports = { buildLocalJobsDocs };
