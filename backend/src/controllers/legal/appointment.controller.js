// /api/advocate-appointments (client) and /api/advocate/appointments (advocate).
const client = require('../../services/legal/clientAppointment.service');
const advocate = require('../../services/legal/advocateAppointment.service');

const ok = (res, message, data) => res.json({ success: true, message, data });
// The user always comes from the login, never from the request.
const input = (req) => ({ ...req.validated.query, ...req.validated.body, ...req.validated.params, userId: req.auth.userId });

const book = async (req, res) => {
  const { appointment, repeated } = await client.book({ userId: req.auth.userId, data: req.validated.body });
  res.status(repeated ? 200 : 201).json({ success: true, message: 'Appointment requested', data: { appointment } });
};
const answer = (message, work) => async (req, res) => ok(res, message, await work(input(req)));

module.exports = {
  client: {
    book,
    list: answer('Your appointments', (i) => client.list(i)),
    get: answer('Appointment', (i) => client.get(i)),
    cancel: answer('Appointment cancelled', (i) => client.cancel(i)),
    requestReschedule: answer('Another time requested', (i) => client.requestReschedule(i)),
    withdrawReschedule: answer('Request withdrawn', (i) => client.withdrawReschedule(i)),
  },
  advocate: {
    list: answer('Appointments', (i) => advocate.list(i)),
    get: answer('Appointment', (i) => advocate.get(i)),
    confirm: answer('Appointment accepted', (i) => advocate.confirm(i)),
    reject: answer('Appointment rejected', (i) => advocate.reject(i)),
    setStatus: answer('Appointment updated', (i) => advocate.setStatus(i)),
    decideReschedule: answer('Answer saved', (i) => advocate.decideReschedule(i)),
    saveConsultation: async (req, res) =>
      ok(res, 'Consultation details saved', await advocate.saveConsultation({ userId: req.auth.userId, code: req.validated.params.code, data: req.validated.body })),
    shareSummary: answer('Summary shared', (i) => advocate.shareSummary(i)),
  },
};
