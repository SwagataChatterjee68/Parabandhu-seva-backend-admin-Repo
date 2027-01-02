// /api/advocate - an advocate's own area. Onboarding needs a login and an application for the
// ADVOCATE role (POST /api/users/me/role-requests), not an approved role.
// The workspace routes below it need the approved ADVOCATE role.
const express = require('express');
const controller = require('../controllers/legal/legal.controller');
const { validate } = require('../middleware/validate');
const { authenticateUser, requireRole } = require('../middleware/auth');
const { legalUploadLimiter } = require('../middleware/rateLimiters');
const workspace = require('../controllers/legal/advocateWorkspace.controller');
const { advocate: appointments } = require('../controllers/legal/appointment.controller');
const a = require('../validators/legal/appointment.validators');
const { advocate: cases } = require('../controllers/legal/case.controller');
const c = require('../validators/legal/case.validators');
const {
  emptyQuery,
  onboardingProfileBody,
  onboardingAreasBody,
  documentTypeParams,
  workspaceProfileBody,
  availabilityBody,
  timeOffBody,
  idParams,
} = require('../validators/legal/legal.validators');

const router = express.Router();

router.use(authenticateUser);
router.get('/onboarding', validate({ query: emptyQuery }), controller.getOnboarding);
router.patch('/onboarding/profile', validate({ body: onboardingProfileBody }), controller.saveProfile);
router.put('/onboarding/practice-areas', validate({ body: onboardingAreasBody }), controller.savePracticeAreas);
router.put(
  '/onboarding/documents/:documentType',
  validate({ params: documentTypeParams }),
  legalUploadLimiter,
  controller.requireUploadsOpen,
  controller.readDocument,
  controller.saveDocument
);

// Workspace (approved advocates). Works while the directory and booking are still closed.
router.use(requireRole('ADVOCATE'));
router.get('/profile', validate({ query: emptyQuery }), workspace.getProfile);
router.patch('/profile', validate({ body: workspaceProfileBody }), workspace.saveProfile);
router.get('/availability', validate({ query: emptyQuery }), workspace.getWeek);
router.put('/availability', validate({ body: availabilityBody }), workspace.saveWeek);
router.get('/time-off', validate({ query: emptyQuery }), workspace.listTimeOff);
router.post('/time-off', validate({ body: timeOffBody }), workspace.addTimeOff);
router.delete('/time-off/:id', validate({ params: idParams }), workspace.removeTimeOff);

// Appointments (L-17 to L-21). They stay usable when the booking switch is turned off.
const byCode = (body) => validate({ params: a.codeParams, ...(body ? { body } : {}) });
router.get('/appointments', validate({ query: a.listQuery }), appointments.list);
router.get('/appointments/:code', validate({ params: a.codeParams, query: a.emptyQuery }), appointments.get);
router.post('/appointments/:code/confirm', byCode(a.confirmBody), appointments.confirm);
router.post('/appointments/:code/reject', byCode(a.rejectBody), appointments.reject);
router.post('/appointments/:code/status', byCode(a.statusBody), appointments.setStatus);
router.post('/appointments/:code/reschedule-decision', byCode(a.rescheduleDecisionBody), appointments.decideReschedule);
router.patch('/appointments/:code/consultation', byCode(a.consultationBody), appointments.saveConsultation);
router.post('/appointments/:code/consultation/share', byCode(), appointments.shareSummary);

// Files: validated, limited and refused while uploads are off, before the body is read.
const receiveFile = [legalUploadLimiter, controller.requireUploadsOpen, controller.readDocument];
router.get('/appointments/:code/documents', validate({ params: a.codeParams, query: a.emptyQuery }), cases.listAppointmentDocuments);
router.post('/appointments/:code/documents', validate({ params: a.codeParams, query: c.advocateUploadQuery }), ...receiveFile, cases.uploadAppointmentDocument);

// Cases (L-22 to L-32). Only proposing one needs the booking switch.
const readCase = (query = c.emptyQuery) => validate({ params: c.codeParams, query });
const writeCase = (body, params = c.codeParams) => validate({ params, body });
router.post('/cases', validate({ body: c.proposeBody }), cases.propose);
router.get('/cases', validate({ query: c.listQuery }), cases.list);
router.get('/cases/:code', readCase(), cases.get);
router.patch('/cases/:code', writeCase(c.editBody), cases.edit);
router.post('/cases/:code/status', writeCase(c.statusBody), cases.setStatus);
router.get('/cases/:code/events', readCase(), cases.events);
router.get('/cases/:code/hearings', readCase(), cases.listHearings);
router.post('/cases/:code/hearings', writeCase(c.hearingBody), cases.addHearing);
router.patch('/cases/:code/hearings/:id', writeCase(c.hearingUpdateBody, c.itemParams), cases.updateHearing);
router.get('/cases/:code/notes', readCase(c.notesQuery), cases.listNotes);
router.post('/cases/:code/notes', writeCase(c.noteBody), cases.addNote);
router.delete('/cases/:code/notes/:id', validate({ params: c.itemParams }), cases.removeNote);
router.get('/cases/:code/documents', readCase(), cases.listDocuments);
router.post('/cases/:code/documents', readCase(c.advocateUploadQuery), ...receiveFile, cases.uploadDocument);

module.exports = router;
