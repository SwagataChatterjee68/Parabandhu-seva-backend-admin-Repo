// /api/legal-cases (client), /api/advocate/cases (advocate) and the documents of cases and
// appointments. There is no admin route for any of this.
const cases = require('../../services/legal/legalCase.service');
const hearings = require('../../services/legal/caseHearing.service');
const notes = require('../../services/legal/caseNote.service');
const documents = require('../../services/legal/legalDocument.service');

const ok = (res, message, data, status = 200) => res.status(status).json({ success: true, message, data });

// The side comes from the route, and the user from the login, never from the request.
const forSide = (side) => {
  const answer = (message, work, status) => async (req, res) =>
    ok(res, message, await work({ ...req.validated.query, ...req.validated.params, side, userId: req.auth.userId }, req.validated.body, req), status);
  const caseDocuments = ({ code, ...i }) => ({ ...i, caseCode: code });
  const appointmentDocuments = ({ code, ...i }) => ({ ...i, appointmentCode: code });
  const upload = (place) => answer('Document added', (i, _, req) => documents.upload({ ...place(i), body: req.body, req }), 201);
  return {
    list: answer('Cases', (i) => cases.list(i)),
    get: answer('Case', (i) => cases.get(i)),
    events: answer('History', (i) => cases.events(i)),
    propose: answer('Case proposed to the client', (i, data) => cases.propose({ userId: i.userId, data }), 201),
    edit: answer('Case saved', (i, data) => cases.edit({ ...i, data })),
    decide: answer('Answer saved', (i, { decision, reason, consentVersion }) => cases.act({ ...i, action: decision, note: reason, consentVersion })),
    close: answer('Case closed', (i, { reason }) => cases.act({ ...i, action: 'CLOSE', note: reason })),
    setStatus: answer('Case updated', (i, { action, note }) => cases.act({ ...i, action, note })),
    listHearings: answer('Hearings', (i) => hearings.list(i)),
    addHearing: answer('Hearing added', (i, data) => hearings.add({ ...i, data }), 201),
    updateHearing: answer('Hearing saved', (i, data) => hearings.update({ ...i, data })),
    listNotes: answer('Notes', (i) => notes.list(i)),
    addNote: answer('Note added', (i, { visibility, body }) => notes.add({ ...i, visibility, body }), 201),
    removeNote: answer('Note deleted', (i) => notes.remove(i)),
    listDocuments: answer('Documents', (i) => documents.list(caseDocuments(i))),
    uploadDocument: upload(caseDocuments),
    listAppointmentDocuments: answer('Documents', (i) => documents.list(appointmentDocuments(i))),
    uploadAppointmentDocument: upload(appointmentDocuments),
  };
};

// One document, for whichever side the signed-in user is on.
const target = (req) => ({ userId: req.auth.userId, publicId: req.validated.params.publicId, req });
const uploadVersion = async (req, res) => ok(res, 'New version added', await documents.uploadVersion({ ...target(req), body: req.body }), 201);
const versions = async (req, res) => ok(res, 'Versions', await documents.versions(target(req)));
const accessLog = async (req, res) => ok(res, 'Access log', await documents.accessLog(target(req)));
const remove = async (req, res) => ok(res, 'Document deleted', await documents.remove(target(req)));
const open = async (req, res) => {
  const { body, mimeType, fileName } = await documents.open(target(req));
  res.set({
    'Content-Type': mimeType,
    'Content-Length': String(body.length),
    'Content-Disposition': `attachment; filename="${fileName}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
};

module.exports = { client: forSide('CLIENT'), advocate: forSide('ADVOCATE'), document: { uploadVersion, versions, accessLog, remove, open } };
