// OpenAPI paths of Legal Services, Phases 4 to 8: general information, advocate onboarding,
// workspace (profile, hours, leave, appointments), search, free slots, booking, cases and
// documents, complaints, admin review, practice areas, appointment monitoring, settings. Merged into the main spec by openapi.js.
const json = (example) => ({ 'application/json': { example } });
const PUBLIC_ID = '5a4c1f0e-8d1b-4c57-9b1c-2f7f0a6f1c11';

const buildLegalDocs = ({ errorRef, commonAuthErrors, activeRoleHeaderParam }) => {
  const error = (description, code, message, details) => errorRef(description, { success: false, message, code, ...(details ? { details } : {}) });
  const profile = {
    barRegistrationNo: 'WB/1234/2015',
    stateBarCouncil: 'Bar Council of West Bengal',
    enrolledOn: '2015-08-20',
    qualification: 'LL.B.',
    courtName: 'Bankura District Court',
    consultationFee: '500.00',
    languages: ['bn', 'en'],
    officeAddress: 'Court Road, Bankura',
    city: 'Bankura',
    district: 'Bankura',
    state: 'West Bengal',
    postalCode: '722101',
    offersInPerson: true,
    offersOnline: true,
    offersPhone: false,
  };
  const onboarding = {
    status: 'PENDING',
    readyForReview: false,
    missing: ['BAR_COUNCIL_ID'],
    profile,
    practiceAreas: [{ id: 3, name: 'Family', isActive: true }],
    documentTypes: [
      { documentType: 'BAR_COUNCIL_ID', label: 'Bar Council enrolment certificate or ID', required: true },
      { documentType: 'ID_PROOF', label: 'Government-issued identity proof', required: true },
      { documentType: 'CERTIFICATE_OF_PRACTICE', label: 'Certificate of Practice', required: false },
    ],
    documents: [{ documentType: 'ID_PROOF', status: 'PENDING', uploadedAt: '2027-01-04T06:10:00.000Z', reviewNote: null }],
  };
  const document = {
    publicId: '0b9a7a52-43e3-4f0e-bb0c-5b7b0a4f3e21',
    documentType: 'ID_PROOF',
    status: 'PENDING',
    mimeType: 'application/pdf',
    sizeBytes: 184320,
    scannedAt: '2027-01-04T06:10:00.000Z',
    uploadedAt: '2027-01-04T06:10:00.000Z',
    reviewNote: null,
    reviewedAt: null,
  };
  const review = {
    user: { publicId: PUBLIC_ID, fullName: 'A. Example', email: 'a@example.com', phone: '+919876543210', status: 'ACTIVE' },
    status: 'PENDING',
    appliedAt: '2027-01-03T06:00:00.000Z',
    verifiedAt: null,
    missingForApproval: ['BAR_COUNCIL_ID', 'ID_PROOF'],
    profile,
    practiceAreas: onboarding.practiceAreas,
    documentTypes: onboarding.documentTypes,
    documents: [document],
  };
  const area = { id: 3, key: 'FAMILY', name: 'Family', description: null, sortOrder: 30, isActive: true, advocateCount: 0, createdAt: '2027-01-03T06:00:00.000Z', updatedAt: '2027-01-03T06:00:00.000Z' };
  const settings = {
    directoryEnabled: false,
    bookingEnabled: false,
    uploadsEnabled: false,
    legalOpinion: null,
    showConsultationFee: false,
    minLeadMinutes: 120,
    maxAdvanceDays: 30,
    maxPendingAppointments: 3,
    closedCaseRetentionDays: null,
    disclaimerText: 'DRAFT, not yet approved by a lawyer. This app does not give legal advice and is not a law firm.',
    consentVersion: 'draft',
    documentRequirements: { BAR_COUNCIL_ID: 'REQUIRED', ID_PROOF: 'REQUIRED', CERTIFICATE_OF_PRACTICE: 'OPTIONAL' },
    documentKeyFingerprints: [],
    uploadConfirmations: { keyBackupsChecked: false, fileBackupWorking: false, retentionAndNoticeApproved: false },
  };
  const closed = (missing) => ({ enabled: false, open: false, missing });
  const settingsView = {
    settings,
    source: 'default',
    invalidStoredValue: false,
    defaults: settings,
    gates: {
      directory: closed(['SERVER_LOCK', 'LEGAL_OPINION', 'APPROVED_TERMS']),
      booking: closed(['SERVER_LOCK', 'LEGAL_OPINION', 'APPROVED_TERMS']),
      uploads: closed(['SCANNER', 'FILE_STORAGE', 'ENCRYPTION_KEY', 'KEY_BACKUPS_CHECKED', 'FILE_BACKUP_WORKING', 'RETENTION_AND_NOTICE_APPROVED']),
    },
    loadedKeys: [],
    version: 'default',
    updatedAt: null,
    updatedBy: null,
    canEdit: true,
  };

  const operation = (admin) => (tag, summary, { description, parameters = [], body, success, status = 200, responses = {} }) => ({
    tags: [tag],
    summary,
    ...(description ? { description } : {}),
    security: [admin ? { AdminBearerAuth: [] } : { AppBearerAuth: [] }],
    parameters: admin ? parameters : [activeRoleHeaderParam, ...parameters],
    ...(body ? { requestBody: { required: true, content: body } } : {}),
    responses: { [status]: success, 400: errorRef('Validation error (VALIDATION_ERROR)'), ...commonAuthErrors, ...responses },
  });
  const app = operation(false);
  const admin = operation(true);
  const ok = (description, message, data) => ({ description, content: json({ success: true, message, data }) });
  const publicIdParam = { name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };
  const noApplication = error('No application for the ADVOCATE role', 'ADVOCATE_APPLICATION_NOT_FOUND', 'Please apply for the advocate role first');
  const suspended = error('The role is suspended (ROLE_SUSPENDED), or the selected role is not active', 'ROLE_SUSPENDED', 'This role is suspended. Please contact support.');
  const advocateNotFound = error('Advocate not found', 'ADVOCATE_NOT_FOUND', 'Advocate not found');
  const documentNotFound = error('Document not found or replaced', 'DOCUMENT_NOT_FOUND', 'Document not found. The advocate may have replaced it.');

  const card = {
    publicId: PUBLIC_ID,
    fullName: 'A. Example',
    avatarUrl: null,
    practiceAreas: [{ id: 3, name: 'Family' }],
    languages: ['bn', 'en'],
    city: 'Bankura',
    district: 'Bankura',
    courtName: 'Bankura District Court',
    consultationTypes: ['IN_PERSON', 'ONLINE'],
    consultationFee: null,
  };
  const workspaceProfile = { publicId: PUBLIC_ID, fullName: 'A. Example', status: 'APPROVED', verifiedAt: '2027-01-05T06:00:00.000Z', acceptingAppointments: true, profile, practiceAreas: onboarding.practiceAreas };
  const week = { timeZone: 'Asia/Kolkata', items: [{ weekday: 1, startTime: '10:00', endTime: '13:00', slotMinutes: 30 }] };
  const timeOff = { id: 7, startsAt: '2027-01-20T18:30:00.000Z', endsAt: '2027-01-22T18:30:00.000Z' };
  const modes = { type: 'string', enum: ['IN_PERSON', 'ONLINE', 'PHONE'] };
  const query = (name, schema, extra = {}) => ({ name, in: 'query', schema, ...extra });
  const closedOr = (code, message) => error(`LEGAL_SERVICES_DISABLED (the default)${code ? ` or ${code}` : ''}`, 'LEGAL_SERVICES_DISABLED', message || 'This service is not available');
  const needsRole = error('Needs the approved ADVOCATE role', 'ROLE_REQUIRED', 'This action requires one of these roles: ADVOCATE');

  const CODE = 'LA8F3KQ2ZT';
  const codeParam = { name: 'code', in: 'path', required: true, schema: { type: 'string', example: CODE } };
  const listParams = [
    query('view', { type: 'string', enum: ['ALL', 'UPCOMING', 'HISTORY'], default: 'ALL' }),
    query('status', { type: 'string', enum: ['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] }),
    query('page', { type: 'integer', minimum: 1, default: 1 }),
    query('pageSize', { type: 'integer', minimum: 1, maximum: 100, default: 20 }),
  ];
  const appointmentBase = {
    appointmentCode: CODE,
    status: 'PENDING',
    rejected: false,
    cancelledBy: null,
    startsAt: '2027-01-11T04:30:00.000Z',
    endsAt: '2027-01-11T05:00:00.000Z',
    timeZone: 'Asia/Kolkata',
    consultationType: 'ONLINE',
    requestedAt: '2027-01-08T04:30:00.000Z',
    respondedAt: null,
    cancelledAt: null,
    completedAt: null,
  };
  const appointmentShared = { ...appointmentBase, practiceArea: { id: 3, name: 'Family' }, fee: '500.00', currency: 'INR', clientNote: 'Need advice about a family matter.', statusReason: null, rescheduleRequest: null };
  const clientAppointment = {
    ...appointmentShared,
    advocate: { publicId: PUBLIC_ID, fullName: 'A. Example', avatarUrl: null },
    paymentNote: 'Pay the advocate directly.',
    canCancel: true,
    canRequestReschedule: false,
    consultation: null,
  };
  const meeting = { meetingUrl: 'https://meet.example.com/abc-defg', joiningNote: 'Please join five minutes early.', address: null, sharedSummary: null, nextSteps: null, sharedAt: null };
  const accepted = { status: 'CONFIRMED', respondedAt: '2027-01-08T06:00:00.000Z' };
  const clientConfirmed = { ...clientAppointment, ...accepted, canRequestReschedule: true, consultation: meeting };
  const asked = { startsAt: '2027-01-11T05:30:00.000Z', endsAt: '2027-01-11T06:00:00.000Z', reason: 'I work in the morning', requestedAt: '2027-01-08T07:00:00.000Z' };
  const advocateAppointment = { ...appointmentShared, client: { fullName: 'Client Example', phone: null }, availableActions: ['CONFIRM', 'REJECT'], consultation: null };
  const advocateConfirmed = { ...advocateAppointment, ...accepted, client: { fullName: 'Client Example', phone: '+919000000000' }, availableActions: ['CANCEL'], consultation: { ...meeting, privateNote: null } };
  const cancelledBy = (side, reason) => ({ status: 'CANCELLED', cancelledBy: side, cancelledAt: '2027-01-08T08:00:00.000Z', statusReason: reason });
  const event = (name, status, by, reason = null) => ({ event: name, status, by, at: '2027-01-08T04:30:00.000Z', reason });
  const one = (message, appointment, history = [event('CREATED', 'PENDING', 'CLIENT')]) => ok(message, message, { appointment: { ...appointment, history } });
  const many = (item) => ok('Appointments', 'Appointments', { items: [item], pagination: { page: 1, pageSize: 20, total: 1 } });
  const noAppointment = error('Not found, or it belongs to someone else', 'APPOINTMENT_NOT_FOUND', 'Appointment not found');
  const wrongStatus = (more = '') => error(`INVALID_TRANSITION, APPOINTMENT_STARTED, APPOINTMENT_NOT_STARTED or APPOINTMENT_CHANGED${more}`, 'INVALID_TRANSITION', 'This is not possible: the appointment is CANCELLED', { status: 'CANCELLED' });
  const busy = error('Too many changes at the same moment', 'TRY_AGAIN', 'The service is busy. Please try again.');
  const changeErrors = (more) => ({ 404: noAppointment, 409: wrongStatus(more), 503: busy });
  const adminAppointment = { ...appointmentBase, advocate: { publicId: PUBLIC_ID, fullName: 'A. Example' }, client: { publicId: '7c0c6c52-3f0e-4a53-9c6e-0d8f7a1f2b33', fullName: 'Client Example' } };


  // ---- Cases and documents (Phase 7) ----
  const CASE = 'LC7K2M9QXD';
  const caseCode = { name: 'code', in: 'path', required: true, schema: { type: 'string', example: CASE } };
  const itemId = { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } };
  const caseTypes = { type: 'string', enum: ['COURT_CASE', 'LEGAL_NOTICE', 'DOCUMENT_WORK', 'ADVICE', 'SETTLEMENT', 'OTHER'] };
  const visibilities = { type: 'string', enum: ['SHARED', 'PRIVATE'] };
  const pages = listParams.slice(2);
  const legalCase = {
    caseCode: CASE,
    status: 'ACTIVE',
    caseType: 'COURT_CASE',
    practiceArea: { id: 3, name: 'Family' },
    title: 'Family matter',
    description: null,
    court: { name: 'Bankura District Court', caseNo: 'MS 12/2027', cnrNumber: 'WBBK010001232027' },
    nextHearing: { id: 4, hearingAt: '2027-02-15T05:00:00.000Z', purpose: 'First hearing', courtRoom: '3' },
    appointmentCode: CODE,
    advocate: { publicId: PUBLIC_ID, fullName: 'A. Example', avatarUrl: null },
    closingNote: null,
    createdAt: '2027-01-12T06:00:00.000Z',
    updatedAt: '2027-01-13T06:00:00.000Z',
    acceptedAt: '2027-01-12T09:00:00.000Z',
    closedAt: null,
    readOnly: false,
    availableActions: ['CLOSE'],
    notice: 'This is a private workspace for you and the advocate. It is not a court filing, a vakalatnama or a legal agreement. Please confirm hearing dates with the advocate or the court.',
  };
  const advocateCase = { ...legalCase, advocate: undefined, client: { fullName: 'Client Example' }, availableActions: ['HOLD', 'CLOSE'] };
  const proposed = { ...advocateCase, status: 'PROPOSED', nextHearing: null, acceptedAt: null, readOnly: true, availableActions: ['WITHDRAW'] };
  const hearing = { id: 4, hearingAt: '2027-02-15T05:00:00.000Z', purpose: 'First hearing', courtRoom: '3', status: 'SCHEDULED', result: null };
  const note = { id: 9, visibility: 'SHARED', body: 'Please bring the original certificate.', by: 'ADVOCATE', mine: false, createdAt: '2027-01-13T06:00:00.000Z' };
  const file = { id: '3c1de0c5-2f0f-4a3c-8c7d-4a3b1c1f9a10', title: 'Marriage certificate', category: 'EVIDENCE', visibility: 'SHARED', version: 2, mimeType: 'application/pdf', sizeBytes: 184320, sha256: '9f2c...', uploadedByMe: true, createdAt: '2027-01-13T06:00:00.000Z' };
  const noCase = error('Not found, or it belongs to someone else', 'CASE_NOT_FOUND', 'Case not found');
  const caseState = (more = '') => error(`INVALID_TRANSITION, CASE_NOT_ACCEPTED, CASE_CLOSED or CASE_CHANGED${more}`, 'CASE_CLOSED', 'This case is closed and can only be read', { status: 'CLOSED' });
  const caseErrors = (more) => ({ 404: noCase, 409: caseState(more), 503: busy });
  const binary = Object.fromEntries(['application/pdf', 'image/jpeg', 'image/png'].map((t) => [t, { schema: { type: 'string', format: 'binary' } }]));
  const uploadErrors = (notFound, conflict) => ({
    400: error('Validation error, or not a PDF, JPEG or PNG (INVALID_FILE)', 'INVALID_FILE', 'Send a valid PDF, JPEG or PNG file as the request body'),
    404: notFound,
    409: conflict,
    413: errorRef('File too large (PAYLOAD_TOO_LARGE)'),
    422: error('The malware scan refused the file', 'FILE_REJECTED', 'This file was refused by the security check. Please choose another file.'),
    429: errorRef('Too many uploads (RATE_LIMITED)'),
    503: error('UPLOADS_DISABLED (the default), UPLOADS_NOT_CONFIGURED, SCAN_UNAVAILABLE or TRY_AGAIN', 'UPLOADS_DISABLED', 'Document upload is not available yet'),
  });
  const fileRules = 'The request body is the file: PDF, JPEG or PNG, at most 10 MB. It is scanned for malware and encrypted before it is stored. At most 20 uploads per hour.';
  const uploadParams = (isAdvocate) => [
    query('category', { type: 'string', enum: ['IDENTITY', 'EVIDENCE', 'COURT_ORDER', 'PETITION', 'AGREEMENT', 'NOTICE', 'OTHER'] }, { required: true }),
    query('title', { type: 'string', minLength: 2, maxLength: 180 }, { required: true }),
    ...(isAdvocate ? [query('visibility', visibilities, { required: true, description: 'PRIVATE: only you can find it' })] : []),
  ];
  // The same lists, notes and documents for both sides.
  const sharedCasePaths = (base, tag, isAdvocate) => {
    const role = isAdvocate ? { 403: needsRole } : {};
    return {
      [`${base}/{code}/events`]: {
        get: app(tag, 'History of a case', { parameters: [caseCode], success: ok('History', 'History', { items: [event('PROPOSED', 'PROPOSED', 'ADVOCATE'), event('ACCEPTED', 'ACTIVE', 'CLIENT')] }), responses: { ...role, 404: noCase } }),
      },
      [`${base}/{code}/notes`]: {
        get: app(tag, 'Shared notes and your own private notes', {
          parameters: [caseCode, query('visibility', visibilities), ...pages],
          success: ok('Notes', 'Notes', { items: [note], pagination: { page: 1, pageSize: 20, total: 1 } }),
          responses: { ...role, 404: noCase },
        }),
        post: app(tag, 'Add a note', {
          description: 'SHARED is read by both sides and notifies the other one. PRIVATE is read only by you, and the other side is not told that it exists. Notes cannot be changed, only deleted.',
          parameters: [caseCode],
          body: json({ visibility: 'SHARED', body: 'Please bring the original certificate.' }),
          status: 201,
          success: ok('Added', 'Note added', { note: { ...note, mine: true } }),
          responses: { ...role, ...caseErrors(' or NOTE_LIMIT') },
        }),
      },
      [`${base}/{code}/notes/{id}`]: {
        delete: app(tag, 'Delete your own note', { parameters: [caseCode, itemId], success: ok('Deleted', 'Note deleted', { id: 9, deleted: true }), responses: { ...role, ...caseErrors(), 404: error('CASE_NOT_FOUND or NOTE_NOT_FOUND', 'NOTE_NOT_FOUND', 'Note not found') } }),
      },
      [`${base}/{code}/documents`]: {
        get: app(tag, 'Documents of a case (newest version of each)', { parameters: [caseCode], success: ok('Documents', 'Documents', { items: [{ ...file, versionCount: 2 }] }), responses: { ...role, 404: noCase } }),
        post: app(tag, 'Add a document to a case (closed by default)', { description: fileRules, parameters: [caseCode, ...uploadParams(isAdvocate)], body: binary, status: 201, success: ok('Added', 'Document added', { document: { ...file, version: 1 } }), responses: { ...role, ...uploadErrors(noCase, caseState(' or DOCUMENT_LIMIT')) } }),
      },
    };
  };
  const appointmentDocumentPaths = (base, tag, isAdvocate) => ({
    [`${base}/{code}/documents`]: {
      get: app(tag, 'Documents of an appointment', { parameters: [codeParam], success: ok('Documents', 'Documents', { items: [{ ...file, versionCount: 2 }] }), responses: { ...(isAdvocate ? { 403: needsRole } : {}), 404: noAppointment } }),
      post: app(tag, 'Add a document to an appointment (closed by default)', {
        description: `While the appointment is confirmed, and for 7 days after it is completed. ${fileRules}`,
        parameters: [codeParam, ...uploadParams(isAdvocate)],
        body: binary,
        status: 201,
        success: ok('Added', 'Document added', { document: { ...file, version: 1 } }),
        responses: { ...(isAdvocate ? { 403: needsRole } : {}), ...uploadErrors(noAppointment, error('INVALID_TRANSITION or DOCUMENT_LIMIT', 'INVALID_TRANSITION', 'Documents can be added while the appointment is confirmed, and for 7 days after it')) },
      }),
    },
  });
  const fileParam = { ...publicIdParam, description: 'The id of this version' };
  const noFile = error('Not found, deleted, private, or it belongs to someone else', 'DOCUMENT_NOT_FOUND', 'Document not found');
  const notOwner = error('Uploaded by the other side', 'NOT_DOCUMENT_OWNER', 'Only the person who uploaded this document can do this');
  const caseFilters = [query('view', { type: 'string', enum: ['ALL', 'OPEN', 'ENDED'], default: 'ALL' }), query('status', { type: 'string', enum: ['PROPOSED', 'ACTIVE', 'ON_HOLD', 'CLOSED', 'DECLINED', 'WITHDRAWN'] }), query('caseType', caseTypes), ...pages];
  const caseList = (item) => ok('Cases', 'Cases', { items: [item], pagination: { page: 1, pageSize: 20, total: 1 } });
  const caseInput = { title: 'Family matter', practiceAreaId: 3, caseType: 'COURT_CASE', court: { name: 'Bankura District Court', caseNo: 'MS 12/2027', cnrNumber: 'WBBK010001232027' } };
  const wrongArea = error('Validation error, or not one of your practice areas (PRACTICE_AREA_UNAVAILABLE)', 'PRACTICE_AREA_UNAVAILABLE', 'Choose one of your practice areas');
  const COMPLAINT = 'LP4H8T2WXM';
  const complaintCode = { name: 'code', in: 'path', required: true, schema: { type: 'string', example: COMPLAINT } };
  const categories = { type: 'string', enum: ['NO_SHOW', 'CONDUCT', 'FEE', 'PRIVACY', 'FALSE_PROFILE', 'OTHER'] };
  const complaintBase = { complaintCode: COMPLAINT, category: 'NO_SHOW', status: 'OPEN', createdAt: '2027-01-12T06:00:00.000Z', updatedAt: '2027-01-12T06:00:00.000Z', closedAt: null };
  const words = { description: 'The advocate did not join.', resolutionNote: null };
  const ownComplaint = { ...complaintBase, appointmentCode: CODE, caseCode: null, ...words };
  const listedComplaint = { ...complaintBase, complainant: { publicId: '7c0c6c52-3f0e-4a53-9c6e-0d8f7a1f2b33', fullName: 'Client Example' }, advocate: { publicId: PUBLIC_ID, fullName: 'A. Example' }, appointment: { appointmentCode: CODE, status: 'CONFIRMED', startsAt: '2027-01-11T04:30:00.000Z' }, case: null };
  const adminComplaint = { ...listedComplaint, ...words, handledBy: null, nextStatuses: ['IN_REVIEW', 'RESOLVED', 'REJECTED'] };
  const complaintList = (item) => ok('Complaints', 'Complaints', { items: [item], pagination: { page: 1, pageSize: 20, total: 1 } });
  const noComplaint = error('Not found, or it belongs to someone else', 'COMPLAINT_NOT_FOUND', 'Complaint not found');
  const complaintPaths = {
    '/api/legal-complaints': {
      get: app('Legal Complaints', 'Own complaints, newest first', { parameters: pages, success: complaintList(ownComplaint) }),
      post: app('Legal Complaints', 'Complain about an own appointment or case', {
        description: 'For the client. Send `appointmentCode`, `caseCode`, or both (same advocate). An admin reads the text, so the app should tell the client not to write confidential case details in it. At most 5 open complaints.',
        body: json({ appointmentCode: CODE, category: 'NO_SHOW', description: words.description }),
        status: 201,
        success: ok('Sent', 'Complaint sent', { complaint: ownComplaint }),
        responses: { 404: error('APPOINTMENT_NOT_FOUND or CASE_NOT_FOUND', 'APPOINTMENT_NOT_FOUND', 'Appointment not found'), 409: error('COMPLAINT_ALREADY_OPEN or COMPLAINT_LIMIT', 'COMPLAINT_ALREADY_OPEN', 'You already have an open complaint about this', { complaintCode: COMPLAINT }), 503: busy },
      }),
    },
    '/api/legal-complaints/{code}': { get: app('Legal Complaints', 'One complaint with the answer', { parameters: [complaintCode], success: ok('Complaint', 'Complaint', { complaint: ownComplaint }), responses: { 404: noComplaint } }) },
    '/api/admin/legal/complaints': {
      get: admin('Admin Legal Services', 'Complaints, newest first (advocates.manage)', {
        parameters: [query('status', { type: 'string', enum: ['OPEN', 'IN_REVIEW', 'RESOLVED', 'REJECTED'] }), query('category', categories), query('code', { type: 'string', example: COMPLAINT }), ...pages],
        success: complaintList(listedComplaint),
      }),
    },
    '/api/admin/legal/complaints/{code}': {
      get: admin('Admin Legal Services', 'One complaint (advocates.manage)', {
        description: 'What the client wrote, and the code and status of the appointment or case. Never case details, notes or documents.',
        parameters: [complaintCode],
        success: ok('Complaint', 'Complaint', { complaint: adminComplaint }),
        responses: { 404: noComplaint },
      }),
    },
    '/api/admin/legal/complaints/{code}/status': {
      post: admin('Admin Legal Services', 'Review, resolve or reject a complaint (advocates.manage)', {
        description: 'IN_REVIEW, RESOLVED or REJECTED. The last two are final and need `note`, the answer that the client reads. Audit-logged without the note. An admin who is the client or the advocate gets 403.',
        parameters: [complaintCode],
        body: json({ status: 'RESOLVED', note: 'We spoke to the advocate. You can book again.' }),
        success: ok('Saved', 'Complaint saved', { complaint: { ...adminComplaint, status: 'RESOLVED', resolutionNote: 'We spoke to the advocate. You can book again.', closedAt: '2027-01-13T06:00:00.000Z', handledBy: { fullName: 'Admin Example' }, nextStatuses: [] } }),
        responses: { 403: error('PERMISSION_DENIED or OWN_COMPLAINT', 'OWN_COMPLAINT', 'You are part of this complaint. Another admin must handle it.'), 404: noComplaint, 409: error('INVALID_TRANSITION or COMPLAINT_CHANGED', 'INVALID_TRANSITION', 'A complaint that is RESOLVED cannot become REJECTED', { status: 'RESOLVED' }), 503: busy },
      }),
    },
  };

  const casePaths = {
    '/api/legal-cases': { get: app('Legal Cases', 'Own cases', { parameters: caseFilters, success: caseList(legalCase) }) },
    '/api/legal-cases/{code}': { get: app('Legal Cases', 'One case', { parameters: [caseCode], success: ok('Case', 'Case', { case: legalCase }), responses: { 404: noCase } }) },
    '/api/legal-cases/{code}/decision': {
      post: app('Legal Cases', 'Accept or decline a proposed case', {
        description: 'ACCEPT needs the current `consentVersion` and answers 404 LEGAL_SERVICES_DISABLED while booking is switched off. DECLINE always works; its reason is optional.',
        parameters: [caseCode],
        body: json({ decision: 'ACCEPT', consentVersion: '2027-01' }),
        success: ok('Saved', 'Answer saved', { case: legalCase }),
        responses: caseErrors(' or CONSENT_OUTDATED'),
      }),
    },
    '/api/legal-cases/{code}/close': { post: app('Legal Cases', 'Close a case', { description: 'The case stays readable. `reason` is optional.', parameters: [caseCode], body: json({ reason: 'The matter is settled' }), success: ok('Closed', 'Case closed', { case: { ...legalCase, status: 'CLOSED', nextHearing: null, closedAt: '2027-03-01T06:00:00.000Z', readOnly: true, availableActions: [] } }), responses: caseErrors() }) },
    '/api/legal-cases/{code}/hearings': { get: app('Legal Cases', 'Hearings of a case', { parameters: [caseCode], success: ok('Hearings', 'Hearings', { items: [hearing] }), responses: { 404: noCase } }) },
    ...sharedCasePaths('/api/legal-cases', 'Legal Cases', false),
    ...appointmentDocumentPaths('/api/advocate-appointments', 'Legal Appointments', false),
    '/api/legal-documents/{publicId}/content': {
      get: app('Legal Cases', 'Download a document', {
        description: 'Always a download, never cached. Every download is logged; without the log entry nothing is sent. Delete the temporary file after viewing.',
        parameters: [fileParam],
        success: { description: 'The original file', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
        responses: { 404: noFile, 502: errorRef('STORAGE_FAILED, or DOCUMENT_UNREADABLE: damaged or changed in storage'), 503: errorRef('UPLOADS_NOT_CONFIGURED: storage or encryption key missing') },
      }),
    },
    '/api/legal-documents/{publicId}/versions': {
      get: app('Legal Cases', 'All versions of a document', { parameters: [fileParam], success: ok('Versions', 'Versions', { items: [file] }), responses: { 404: noFile } }),
      post: app('Legal Cases', 'Add a new version (closed by default)', {
        description: `Only the uploader, and only from the newest version. Title, category and visibility stay the same; older versions stay readable. ${fileRules}`,
        parameters: [fileParam],
        body: binary,
        status: 201,
        success: ok('Added', 'New version added', { document: file }),
        responses: { 403: notOwner, ...uploadErrors(noFile, error('NOT_LATEST_VERSION, CASE_CLOSED, INVALID_TRANSITION or DOCUMENT_LIMIT', 'NOT_LATEST_VERSION', 'There is already a newer version. Refresh and try again.')) },
      }),
    },
    '/api/legal-documents/{publicId}/access-log': {
      get: app('Legal Cases', 'Who uploaded and opened this version', { description: 'The newest 200 entries.', parameters: [fileParam], success: ok('Access log', 'Access log', { items: [{ action: 'VIEW', by: 'ADVOCATE', me: false, at: '2027-01-14T06:00:00.000Z' }] }), responses: { 404: noFile } }),
    },
    '/api/legal-documents/{publicId}': {
      delete: app('Legal Cases', 'Delete your own document with all its versions', { description: 'Not in a closed case.', parameters: [fileParam], success: ok('Deleted', 'Document deleted', { id: file.id, deleted: true }), responses: { 403: notOwner, 404: noFile, 409: caseState(), 503: busy } }),
    },
    '/api/advocate/cases': {
      get: app('Advocate Workspace', 'Cases', { parameters: caseFilters, success: caseList(advocateCase), responses: { 403: needsRole } }),
      post: app('Advocate Workspace', 'Propose a case (closed by default)', {
        description: 'From an own confirmed or completed appointment; one open case per appointment. The case starts when the client accepts.',
        body: json({ appointmentCode: CODE, ...caseInput }),
        status: 201,
        success: ok('Proposed', 'Case proposed to the client', { case: proposed }),
        responses: { 400: wrongArea, 403: needsRole, 404: closedOr('APPOINTMENT_NOT_FOUND'), 409: error('INVALID_TRANSITION, CASE_ALREADY_OPEN or CLIENT_NOT_AVAILABLE', 'CASE_ALREADY_OPEN', 'This appointment already has an open case'), 503: busy },
      }),
    },
    '/api/advocate/cases/{code}': {
      get: app('Advocate Workspace', 'One case', { parameters: [caseCode], success: ok('Case', 'Case', { case: advocateCase }), responses: { 403: needsRole, 404: noCase } }),
      patch: app('Advocate Workspace', 'Edit details and court information (only the fields sent)', { description: 'The client sees all of this. Use a private note for your own remarks.', parameters: [caseCode], body: json({ court: { caseNo: 'MS 12/2027' } }), success: ok('Saved', 'Case saved', { case: advocateCase }), responses: { 400: wrongArea, 403: needsRole, ...caseErrors() } }),
    },
    '/api/advocate/cases/{code}/status': {
      post: app('Advocate Workspace', 'Withdraw a proposal, hold, resume or close', { description: 'WITHDRAW, HOLD, RESUME or CLOSE. CLOSE needs a note, which the client sees.', parameters: [caseCode], body: json({ action: 'CLOSE', note: 'Order received.' }), success: ok('Saved', 'Case updated', { case: { ...advocateCase, status: 'CLOSED', nextHearing: null, closingNote: 'Order received.', closedAt: '2027-03-01T06:00:00.000Z', readOnly: true, availableActions: [] } }), responses: { 403: needsRole, ...caseErrors() } }),
    },
    '/api/advocate/cases/{code}/hearings': {
      get: app('Advocate Workspace', 'Hearings of a case', { parameters: [caseCode], success: ok('Hearings', 'Hearings', { items: [hearing] }), responses: { 403: needsRole, 404: noCase } }),
      post: app('Advocate Workspace', 'Add a hearing', { description: 'Typed in by the advocate; there is no connection to eCourts. Past hearings can be added. Both sides get a reminder on the day before.', parameters: [caseCode], body: json({ hearingAt: '2027-02-15T05:00:00Z', purpose: 'First hearing', courtRoom: '3' }), status: 201, success: ok('Added', 'Hearing added', { items: [hearing] }), responses: { 403: needsRole, ...caseErrors(', HEARING_EXISTS or HEARING_LIMIT') } }),
    },
    '/api/advocate/cases/{code}/hearings/{id}': {
      patch: app('Advocate Workspace', 'Move or finish a hearing, and add the next one', {
        description: 'Move: send `hearingAt`. Finish: `status` COMPLETED, ADJOURNED or CANCELLED, with `result` and, for the first two, `nextHearing`. Afterwards only `result` can be corrected.',
        parameters: [caseCode, itemId],
        body: json({ status: 'ADJOURNED', result: 'The other party asked for time', nextHearing: { hearingAt: '2027-03-10T05:00:00Z', purpose: 'Evidence' } }),
        success: ok('Saved', 'Hearing saved', { items: [{ ...hearing, status: 'ADJOURNED', result: 'The other party asked for time' }, { ...hearing, id: 5, hearingAt: '2027-03-10T05:00:00.000Z', purpose: 'Evidence', courtRoom: null }] }),
        responses: { 403: needsRole, ...caseErrors(', HEARING_EXISTS, HEARING_NOT_HELD or HEARING_LIMIT'), 404: error('CASE_NOT_FOUND or HEARING_NOT_FOUND', 'HEARING_NOT_FOUND', 'Hearing not found') },
      }),
    },
    ...sharedCasePaths('/api/advocate/cases', 'Advocate Workspace', true),
    ...appointmentDocumentPaths('/api/advocate/appointments', 'Advocate Workspace', true),
  };

  return {
    tags: [
      {
        name: 'Legal Services',
        description:
          'Separate module for advocates. Everything is OFF by default: advocate search and booking need a written Indian legal opinion plus a server lock, and uploads need a working malware scanner, encryption key and file storage. No commission and no paid promotion.',
      },
      {
        name: 'Advocate Onboarding',
        description:
          'Details and documents of an applicant. First apply with `POST /api/users/me/role-requests` (roleKey `ADVOCATE`). Do not send `X-Active-Role: ADVOCATE` here: the role is not active yet.',
      },
      { name: 'Legal Appointments', description: 'The client\'s appointments. Booking and asking for another time answer `404 LEGAL_SERVICES_DISABLED` by default; viewing and cancelling always work.' },
      { name: 'Legal Cases', description: 'Cases, hearings, notes and documents of the client and the advocate. Admins have no access. Proposing and accepting a case answer `404 LEGAL_SERVICES_DISABLED`, and uploading answers `503 UPLOADS_DISABLED`, by default.' },
      { name: 'Legal Complaints', description: 'Complaints of a client about an own appointment or case. They work while the public switches are off.' },
      { name: 'Advocate Workspace', description: 'For approved advocates (ACTIVE `ADVOCATE` role). Works while search and booking are still closed.' },
      { name: 'Admin Legal Services', description: 'Advocate review (`roles.review`), practice areas, appointments and complaints (`advocates.manage`), and settings (saving: Super Admin). Applications are listed and decided in Admin Role Requests.' },
    ],
    paths: {
      ...casePaths,
      ...complaintPaths,
      '/api/legal/config': {
        get: app('Legal Services', 'What is open, terms version, disclaimer and limits', {
          description: 'Hide the client section while `directoryEnabled` is false. `consentVersion: "draft"` means the texts are not approved yet.',
          success: ok('Current state', 'Legal Services', {
            directoryEnabled: false,
            bookingEnabled: false,
            uploadsEnabled: false,
            consentVersion: 'draft',
            disclaimerText: settings.disclaimerText,
            timeZone: 'Asia/Kolkata',
            limits: { minLeadMinutes: 120, maxAdvanceDays: 30, maxPendingAppointments: 3 },
          }),
        }),
      },
      '/api/legal/practice-areas': {
        get: app('Legal Services', 'Active practice areas', { success: ok('Practice areas', 'Practice areas', { items: [{ id: 3, key: 'FAMILY', name: 'Family', description: null }] }) }),
      },
      '/api/advocate/onboarding': {
        get: app('Advocate Onboarding', 'Application status and missing items', {
          description:
            '`missing`: FULL_NAME, BAR_REGISTRATION_NO, STATE_BAR_COUNCIL, ENROLLED_ON, PRACTICE_AREAS, CITY, DISTRICT, STATE, CONSULTATION_TYPE, OFFICE_ADDRESS (only when in person is offered), and each document type that is required in the settings. `documentTypes` lists the documents to show. A rejected document is missing again.',
          success: ok('Application', 'Your application', onboarding),
          responses: { 404: noApplication },
        }),
      },
      '/api/advocate/onboarding/profile': {
        patch: app('Advocate Onboarding', 'Save details (only the fields sent)', {
          description:
            'Before approval every field can be changed; changing `stateBarCouncil` or `enrolledOn` sends an approved Bar Council ID back for review. After approval those two are locked, and required fields cannot be emptied.',
          body: json({ stateBarCouncil: 'Bar Council of West Bengal', enrolledOn: '2015-08-20', languages: ['bn', 'en'], officeAddress: 'Court Road, Bankura', city: 'Bankura', district: 'Bankura', state: 'West Bengal', postalCode: '722101', offersInPerson: true, offersOnline: true, offersPhone: false }),
          success: ok('Saved', 'Profile saved', onboarding),
          responses: { 403: suspended, 404: noApplication, 409: error('REGISTRATION_LOCKED or PROFILE_INCOMPLETE (approved profile)', 'PROFILE_INCOMPLETE', 'An approved profile must stay complete', { missing: ['CITY'] }) },
        }),
      },
      '/api/advocate/onboarding/practice-areas': {
        put: app('Advocate Onboarding', 'Choose one to five practice areas (replaces the choice)', {
          body: json({ practiceAreaIds: [3, 5] }),
          success: ok('Saved', 'Practice areas saved', onboarding),
          responses: { 400: error('Validation error, or an area that is not active (PRACTICE_AREA_UNAVAILABLE)', 'PRACTICE_AREA_UNAVAILABLE', 'One or more practice areas are not available'), 403: suspended, 404: noApplication },
        }),
      },
      '/api/advocate/onboarding/documents/{documentType}': {
        put: app('Advocate Onboarding', 'Upload or replace a verification document', {
          description:
            'The request body is the file: PDF, JPEG or PNG, at most 10 MB. It is scanned for malware and encrypted before it is stored. Replacing starts a new review; an approved document cannot be replaced. At most 20 uploads per hour.',
          parameters: [{ name: 'documentType', in: 'path', required: true, schema: { type: 'string', enum: ['BAR_COUNCIL_ID', 'ID_PROOF', 'CERTIFICATE_OF_PRACTICE'] } }],
          body: Object.fromEntries(['application/pdf', 'image/jpeg', 'image/png'].map((t) => [t, { schema: { type: 'string', format: 'binary' } }])),
          success: ok('Uploaded', 'Document sent for review', onboarding),
          responses: {
            400: error('Not a PDF, JPEG or PNG', 'INVALID_FILE', 'Send a valid PDF, JPEG or PNG file as the request body'),
            403: suspended,
            404: noApplication,
            409: error('Already approved, or not needed (DOCUMENT_NOT_ACCEPTED)', 'DOCUMENT_ALREADY_APPROVED', 'This document is already approved. Please contact support to change it.'),
            413: errorRef('File too large (PAYLOAD_TOO_LARGE)'),
            422: error('The malware scan refused the file', 'FILE_REJECTED', 'This file was refused by the security check. Please choose another file.'),
            429: errorRef('Too many uploads (RATE_LIMITED)'),
            503: error('UPLOADS_DISABLED, UPLOADS_NOT_CONFIGURED or SCAN_UNAVAILABLE', 'UPLOADS_DISABLED', 'Document upload is not available yet'),
          },
        }),
      },
      '/api/advocates': {
        get: app('Legal Services', 'Search advocates (closed by default)', {
          description: 'Always in order of name: no ratings, ranking or promotion. `consultationFee` is null unless the setting `showConsultationFee` is on. Only approved advocates who accept appointments.',
          parameters: [
            query('q', { type: 'string', minLength: 2, maxLength: 120 }, { description: 'Part of the name' }),
            query('practiceAreaId', { type: 'integer', minimum: 1 }),
            query('city', { type: 'string' }),
            query('district', { type: 'string' }),
            query('mode', modes),
            query('language', { type: 'string', example: 'bn' }),
            query('page', { type: 'integer', minimum: 1, default: 1 }),
            query('pageSize', { type: 'integer', minimum: 1, maximum: 100, default: 20 }),
          ],
          success: ok('Advocates', 'Advocates', { items: [card], pagination: { page: 1, pageSize: 20, total: 1 } }),
          responses: { 404: closedOr() },
        }),
      },
      '/api/advocates/{publicId}': {
        get: app('Legal Services', 'Public profile of an advocate (closed by default)', {
          description: 'Never contains the phone, email, office address, full registration number or documents.',
          parameters: [publicIdParam],
          success: ok('Profile', 'Advocate', {
            advocate: { ...card, qualification: 'LL.B.', stateBarCouncil: 'Bar Council of West Bengal', enrolledYear: 2015, registrationNoMasked: 'WB/****/2015', verifiedAt: '2027-01-05T06:00:00.000Z', acceptingAppointments: true },
          }),
          responses: { 404: closedOr('ADVOCATE_NOT_FOUND') },
        }),
      },
      '/api/advocates/{publicId}/dates': {
        get: app('Legal Services', 'Days that still have a free slot (closed by default)', {
          description: 'From today to the last bookable day. India dates.',
          parameters: [publicIdParam, query('mode', modes, { required: true })],
          success: ok('Dates', 'Available dates', { timeZone: 'Asia/Kolkata', dates: [{ date: '2027-01-11', freeSlots: 4 }] }),
          responses: { 404: closedOr('ADVOCATE_NOT_FOUND'), 409: error('Not offered by this advocate', 'CONSULTATION_TYPE_UNAVAILABLE', 'This advocate does not offer this type of consultation', { offered: ['ONLINE'] }) },
        }),
      },
      '/api/advocate-appointments': {
        post: app('Legal Appointments', 'Request an appointment (closed by default)', {
          description:
            'Times are UTC (or with an offset). `appointmentAt` must be the start of a free slot; it is checked again here. The fee comes from the advocate\'s profile; a fee sent by the app is refused. Send the same `idempotencyKey` again after a lost answer: you get the same appointment with 200. `clientNote` must not contain confidential details, because the advocate has not accepted yet. IN_PERSON: the address is shown after acceptance. PHONE: the call is made outside the app. Nothing is recorded.',
          body: json({ advocatePublicId: PUBLIC_ID, appointmentAt: '2027-01-11T04:30:00Z', consultationType: 'ONLINE', practiceAreaId: 3, clientNote: 'Need advice about a family matter.', isAdult: true, consentVersion: '2027-01', idempotencyKey: 'b1f0c7d2-appointment-1' }),
          status: 201,
          success: one('Appointment requested', clientAppointment),
          responses: {
            200: one('The same request was already saved', clientAppointment),
            403: error('ADULT_REQUIRED or SELF_BOOKING', 'ADULT_REQUIRED', 'You must be 18 or older to book'),
            404: closedOr('ADVOCATE_NOT_FOUND'),
            409: error('SLOT_UNAVAILABLE, CLIENT_TIME_CONFLICT, APPOINTMENT_LIMIT, CONSENT_OUTDATED, ADVOCATE_NOT_ACCEPTING, CONSULTATION_TYPE_UNAVAILABLE or IDEMPOTENCY_KEY_REUSED', 'SLOT_UNAVAILABLE', 'This time is no longer available. Please choose another.'),
            503: busy,
          },
        }),
        get: app('Legal Appointments', 'Own appointments', {
          description: 'UPCOMING: open and not over yet, earliest first. HISTORY: everything else, newest first.',
          parameters: listParams,
          success: many(clientAppointment),
        }),
      },
      '/api/advocate-appointments/{code}': {
        get: app('Legal Appointments', 'Details, meeting details and history', {
          description: 'Meeting details appear after the advocate accepts. `rejected` is true when the advocate refused the request.',
          parameters: [codeParam],
          success: one('Appointment', clientConfirmed, [event('CREATED', 'PENDING', 'CLIENT'), event('CONFIRMED', 'CONFIRMED', 'ADVOCATE')]),
          responses: { 404: noAppointment },
        }),
      },
      '/api/advocate-appointments/{code}/cancel': {
        post: app('Legal Appointments', 'Cancel, before the start', {
          description: 'The reason is optional. The slot is free at once.',
          parameters: [codeParam],
          body: json({ reason: 'Not needed now' }),
          success: one('Appointment cancelled', { ...clientAppointment, ...cancelledBy('CLIENT', 'Not needed now'), canCancel: false }),
          responses: changeErrors(),
        }),
      },
      '/api/advocate-appointments/{code}/reschedule': {
        post: app('Legal Appointments', 'Ask for another time (closed by default)', {
          description: 'Only for a CONFIRMED appointment, at most three times. The appointment keeps its time until the advocate accepts. The new time is not reserved.',
          parameters: [codeParam],
          body: json({ appointmentAt: '2027-01-11T05:30:00Z', reason: 'I work in the morning' }),
          success: one('Another time requested', { ...clientConfirmed, canRequestReschedule: false, rescheduleRequest: asked }),
          responses: { 404: closedOr('APPOINTMENT_NOT_FOUND'), 409: wrongStatus(', SLOT_UNAVAILABLE, CLIENT_TIME_CONFLICT, RESCHEDULE_PENDING or RESCHEDULE_LIMIT'), 503: busy },
        }),
        delete: app('Legal Appointments', 'Withdraw the request for another time', {
          parameters: [codeParam],
          success: one('Request withdrawn', clientConfirmed),
          responses: { 404: noAppointment, 409: error('No open request', 'NO_RESCHEDULE_REQUEST', 'There is no open request for another time'), 503: busy },
        }),
      },
      '/api/advocates/{publicId}/slots': {
        get: app('Legal Services', 'Free slots of one day (closed by default)', {
          description: '`date` is a day in India; times are UTC. No weekly hours means no slots. Only a guide: booking checks again.',
          parameters: [publicIdParam, query('date', { type: 'string', format: 'date' }, { required: true }), query('mode', modes, { required: true })],
          success: ok('Slots', 'Available slots', {
            date: '2027-01-11',
            timeZone: 'Asia/Kolkata',
            consultationFee: '500.00',
            currency: 'INR',
            slots: [{ startsAt: '2027-01-11T04:30:00.000Z', endsAt: '2027-01-11T05:00:00.000Z' }],
          }),
          responses: { 404: closedOr('ADVOCATE_NOT_FOUND'), 409: error('Not offered by this advocate', 'CONSULTATION_TYPE_UNAVAILABLE', 'This advocate does not offer this type of consultation', { offered: ['ONLINE'] }) },
        }),
      },
      '/api/advocate/profile': {
        get: app('Advocate Workspace', 'Own advocate profile', { success: ok('Profile', 'Your advocate profile', workspaceProfile), responses: { 403: needsRole } }),
        patch: app('Advocate Workspace', 'Change own profile (only the fields sent)', {
          description: 'Registration details are refused here: an admin changes them. Required details cannot be emptied.',
          body: json({ consultationFee: '600.00', courtName: 'Bankura District Court', languages: ['bn', 'en'], acceptingAppointments: true, practiceAreaIds: [3] }),
          success: ok('Saved', 'Profile saved', workspaceProfile),
          responses: { 403: needsRole, 409: error('A required detail would be removed', 'PROFILE_INCOMPLETE', 'An approved profile must stay complete', { missing: ['CITY'] }) },
        }),
      },
      '/api/advocate/availability': {
        get: app('Advocate Workspace', 'Weekly hours', { success: ok('Weekly hours', 'Weekly hours', week), responses: { 403: needsRole } }),
        put: app('Advocate Workspace', 'Save weekly hours (replaces the whole week)', {
          description: 'India time. `weekday` 0 is Sunday. Several periods per day are allowed, without overlaps. An empty list means not bookable.',
          body: json({ slots: week.items }),
          success: ok('Saved', 'Weekly hours saved', week),
          responses: { 400: error('VALIDATION_ERROR or AVAILABILITY_OVERLAP', 'AVAILABILITY_OVERLAP', 'Two periods on the same day overlap'), 403: needsRole },
        }),
      },
      '/api/advocate/time-off': {
        get: app('Advocate Workspace', 'Current and future leave', { success: ok('Leave', 'Leave', { items: [timeOff] }), responses: { 403: needsRole } }),
        post: app('Advocate Workspace', 'Add leave', {
          description: 'Does not cancel appointments: `clashingAppointments` lists the codes of those in this period.',
          body: json({ startsAt: '2027-01-20T18:30:00Z', endsAt: '2027-01-22T18:30:00Z' }),
          status: 201,
          success: ok('Added', 'Leave added', { timeOff, clashingAppointments: [] }),
          responses: { 403: needsRole, 409: error('TIME_OFF_OVERLAP or TIME_OFF_LIMIT', 'TIME_OFF_OVERLAP', 'You already have leave in this period') },
        }),
      },
      '/api/advocate/time-off/{id}': {
        delete: app('Advocate Workspace', 'Remove leave', {
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
          success: ok('Removed', 'Leave removed', { id: 7, deleted: true }),
          responses: { 403: needsRole, 404: error('Not found', 'TIME_OFF_NOT_FOUND', 'Leave not found') },
        }),
      },
      '/api/advocate/appointments': {
        get: app('Advocate Workspace', 'Requests and appointments', {
          description: 'New requests: `view=UPCOMING&status=PENDING`. An open request for another time is in `rescheduleRequest`.',
          parameters: listParams,
          success: many(advocateAppointment),
          responses: { 403: needsRole },
        }),
      },
      '/api/advocate/appointments/{code}': {
        get: app('Advocate Workspace', 'One appointment', {
          description: 'The client\'s phone number is null until the appointment is accepted.',
          parameters: [codeParam],
          success: one('Appointment', advocateAppointment),
          responses: { 403: needsRole, 404: noAppointment },
        }),
      },
      '/api/advocate/appointments/{code}/confirm': {
        post: app('Advocate Workspace', 'Accept a request', {
          description: 'ONLINE needs `meetingUrl` (https). PHONE needs `joiningNote`: who calls, and on which number. IN_PERSON copies the office address; `joiningNote` is optional.',
          parameters: [codeParam],
          body: json({ meetingUrl: meeting.meetingUrl, joiningNote: meeting.joiningNote }),
          success: one('Appointment accepted', advocateConfirmed),
          responses: { 403: needsRole, ...changeErrors(' or PROFILE_INCOMPLETE') },
        }),
      },
      '/api/advocate/appointments/{code}/reject': {
        post: app('Advocate Workspace', 'Refuse a request (reason required)', {
          description: 'The status becomes CANCELLED with `rejected: true`, and the slot is free at once. The client sees the reason.',
          parameters: [codeParam],
          body: json({ reason: 'Conflict of interest' }),
          success: one('Appointment rejected', { ...advocateAppointment, ...cancelledBy('ADVOCATE', 'Conflict of interest'), rejected: true, availableActions: [] }),
          responses: { 403: needsRole, ...changeErrors() },
        }),
      },
      '/api/advocate/appointments/{code}/status': {
        post: app('Advocate Workspace', 'Cancel, complete or mark as no-show', {
          description: 'For a CONFIRMED appointment. CANCEL: before the start, with a reason. COMPLETE and NO_SHOW: after the start, without a reason.',
          parameters: [codeParam],
          body: json({ action: 'CANCEL', reason: 'Court hearing on the same day' }),
          success: one('Appointment updated', { ...advocateConfirmed, ...cancelledBy('ADVOCATE', 'Court hearing on the same day'), client: { fullName: 'Client Example', phone: null }, availableActions: [] }),
          responses: { 403: needsRole, ...changeErrors() },
        }),
      },
      '/api/advocate/appointments/{code}/reschedule-decision': {
        post: app('Advocate Workspace', 'Answer a request for another time', {
          description: 'ACCEPT checks the new time again and moves the appointment. REJECT needs a reason; the appointment stays as it was.',
          parameters: [codeParam],
          body: json({ decision: 'ACCEPT' }),
          success: one('Answer saved', { ...advocateConfirmed, startsAt: asked.startsAt, endsAt: asked.endsAt }),
          responses: { 403: needsRole, ...changeErrors(', NO_RESCHEDULE_REQUEST, SLOT_UNAVAILABLE or CLIENT_TIME_CONFLICT') },
        }),
      },
      '/api/advocate/appointments/{code}/consultation': {
        patch: app('Advocate Workspace', 'Meeting details, draft summary, private note (only the fields sent)', {
          description: 'Meeting details only while CONFIRMED; the client is told. `privateNote` is never shown to anyone else. Changing a shared summary makes it a draft again.',
          parameters: [codeParam],
          body: json({ sharedSummary: 'We discussed the papers.', nextSteps: 'Bring the original deed.', privateNote: 'Check the limitation period.' }),
          success: one('Consultation details saved', { ...advocateConfirmed, consultation: { ...meeting, sharedSummary: 'We discussed the papers.', nextSteps: 'Bring the original deed.', privateNote: 'Check the limitation period.' } }),
          responses: { 403: needsRole, ...changeErrors() },
        }),
      },
      '/api/advocate/appointments/{code}/consultation/share': {
        post: app('Advocate Workspace', 'Share the summary with the client', {
          description: 'Only after COMPLETED.',
          parameters: [codeParam],
          success: one('Summary shared', { ...advocateConfirmed, status: 'COMPLETED', completedAt: '2027-01-11T05:00:00.000Z', availableActions: [], consultation: { ...meeting, sharedSummary: 'We discussed the papers.', sharedAt: '2027-01-11T05:10:00.000Z', privateNote: null } }),
          responses: { 403: needsRole, ...changeErrors(' or NOTHING_TO_SHARE') },
        }),
      },
      '/api/admin/legal/overview': {
        get: admin('Admin Legal Services', 'Counts (advocates.manage)', {
          description: 'Counts only: admins cannot read cases, notes or documents. `overlappingAppointments` must always be 0. Another value means that two open appointments of one advocate overlap.',
          success: ok('Overview', 'Legal Services overview', { waitingApplications: 2, appointments: { PENDING: 1, CONFIRMED: 3, COMPLETED: 5, CANCELLED: 1, NO_SHOW: 0 }, cases: { PROPOSED: 1, ACTIVE: 2, ON_HOLD: 0, CLOSED: 1, DECLINED: 0, WITHDRAWN: 0 }, complaints: { OPEN: 1, IN_REVIEW: 0, RESOLVED: 2, REJECTED: 0 }, upcomingAppointments: 4, overlappingAppointments: 0 }),
        }),
      },
      '/api/admin/legal/appointments': {
        get: admin('Admin Legal Services', 'Appointment monitoring (advocates.manage)', {
          description: 'Who, when and status only. Never the client\'s note, meeting details, summary, practice area or private reasons.',
          parameters: [...listParams, query('code', { type: 'string', example: CODE }), query('advocatePublicId', { type: 'string', format: 'uuid' }), query('from', { type: 'string', format: 'date' }, { description: 'India date of the appointment' }), query('to', { type: 'string', format: 'date' })],
          success: many(adminAppointment),
        }),
      },
      '/api/admin/legal/appointments/{code}': {
        get: admin('Admin Legal Services', 'One appointment with its history (advocates.manage)', {
          description: 'Reasons written by the client or the advocate are null.',
          parameters: [codeParam],
          success: one('Appointment', adminAppointment),
          responses: { 404: noAppointment },
        }),
      },
      '/api/admin/legal/appointments/{code}/cancel': {
        post: admin('Admin Legal Services', 'Cancel an open appointment (advocates.manage)', {
          description: 'Audit-logged. Both sides are told and can read the reason.',
          parameters: [codeParam],
          body: json({ reason: 'Reported problem' }),
          success: one('Appointment cancelled', { ...adminAppointment, status: 'CANCELLED', cancelledBy: 'ADMIN', cancelledAt: '2027-01-08T08:00:00.000Z' }, [event('CREATED', 'PENDING', 'CLIENT'), event('CANCELLED', 'CANCELLED', 'ADMIN', 'Reported problem')]),
          responses: changeErrors(),
        }),
      },
      '/api/admin/legal/advocates/{publicId}': {
        get: admin('Admin Legal Services', 'Review page of one advocate: checklist, details, documents (roles.review)', {
          description: '`publicId` is the user public id from the role request list.',
          parameters: [publicIdParam],
          success: ok('Application', 'Advocate application', review),
          responses: { 404: advocateNotFound },
        }),
      },
      '/api/admin/legal/advocates/{publicId}/registration': {
        patch: admin('Admin Legal Services', 'Correct registration details after checking new proof (roles.review)', {
          description: 'Audit-logged with the old and new values and the reason.',
          parameters: [publicIdParam],
          body: json({ stateBarCouncil: 'Bar Council of West Bengal', reason: 'New certificate checked' }),
          success: ok('Saved', 'Registration details saved', review),
          responses: { 404: advocateNotFound, 409: error('Number used by another advocate', 'PROFESSIONAL_ID_IN_USE', 'These professional registration details are already in use') },
        }),
      },
      '/api/admin/legal/advocate-documents/{publicId}/content': {
        get: admin('Admin Legal Services', 'Download a verification document (roles.review)', {
          description: 'Always a download, never cached. Every opening is audit-logged; without the audit entry nothing is sent.',
          parameters: [publicIdParam],
          success: { description: 'The original file', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
          responses: { 404: documentNotFound, 502: errorRef('STORAGE_FAILED, or DOCUMENT_UNREADABLE: damaged or changed in storage'), 503: errorRef('UPLOADS_NOT_CONFIGURED: storage or encryption key missing') },
        }),
      },
      '/api/admin/legal/advocate-documents/{publicId}/decision': {
        post: admin('Admin Legal Services', 'Approve or reject a verification document (roles.review)', {
          parameters: [publicIdParam],
          body: json({ decision: 'REJECT', note: 'The photo is not readable' }),
          success: ok('Saved', 'Decision saved', { document: { ...document, status: 'REJECTED', reviewNote: 'The photo is not readable' } }),
          responses: { 404: documentNotFound, 409: error('The advocate is already approved', 'INVALID_TRANSITION', 'This advocate is approved. Suspend the advocate before rejecting a document.') },
        }),
      },
      '/api/admin/legal/practice-areas': {
        get: admin('Admin Legal Services', 'All practice areas (advocates.manage)', { success: ok('Practice areas', 'Practice areas', { items: [area] }) }),
        post: admin('Admin Legal Services', 'Add a practice area (advocates.manage)', {
          description: '`key` cannot be changed later.',
          body: json({ key: 'FAMILY', name: 'Family', sortOrder: 30 }),
          status: 201,
          success: ok('Added', 'Practice area added', { practiceArea: area }),
          responses: { 409: error('Key already exists', 'PRACTICE_AREA_EXISTS', 'A practice area with this key already exists') },
        }),
      },
      '/api/admin/legal/practice-areas/{id}': {
        patch: admin('Admin Legal Services', 'Rename, reorder or switch off a practice area (advocates.manage)', {
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
          body: json({ isActive: false }),
          success: ok('Saved', 'Practice area saved', { practiceArea: { ...area, isActive: false } }),
          responses: { 404: error('Not found', 'PRACTICE_AREA_NOT_FOUND', 'Practice area not found') },
        }),
      },
      '/api/admin/legal/settings': {
        get: admin('Admin Legal Services', 'Settings, and what is missing before each feature can open (advocates.manage)', {
          description: '`gates.*.open` is the real state. `loadedKeys` lists key versions and fingerprints, never keys.',
          success: ok('Settings', 'Legal Services settings', settingsView),
        }),
        put: admin('Admin Legal Services', 'Save all settings (Super Admin)', {
          description:
            'Send every setting plus `expectedVersion` from GET. `directoryEnabled` and `bookingEnabled` need the server lock, a complete positive `legalOpinion` covering that feature and topics C1, C2, C3 and C5, and an approved `consentVersion`. `uploadsEnabled` needs the scanner test, file storage, a recorded key fingerprint and all three confirmations. `documentRequirements`: REQUIRED, OPTIONAL or OFF for each document; BAR_COUNCIL_ID must stay REQUIRED.',
          body: json({ ...settings, expectedVersion: 'default' }),
          success: ok('Saved', 'Legal Services settings saved', { ...settingsView, source: 'stored', changed: ['minLeadMinutes'] }),
          responses: {
            409: error('LEGAL_OPINION_REQUIRED, UPLOAD_REQUIREMENTS_NOT_MET or SETTINGS_CHANGED', 'LEGAL_OPINION_REQUIRED', 'The directory cannot be opened before the written legal opinion and the server lock are in place.', {
              feature: 'directory',
              missing: ['SERVER_LOCK', 'LEGAL_OPINION'],
            }),
          },
        }),
      },
    },
  };
};

module.exports = { buildLegalDocs };
