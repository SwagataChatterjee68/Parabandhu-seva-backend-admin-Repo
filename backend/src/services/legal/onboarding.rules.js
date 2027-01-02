// Rules for an advocate's application (design section 4.2). Pure functions, no database.
// The documents the app knows. Which ones are REQUIRED, OPTIONAL or OFF is a setting
// (legalSettings.store.js, documentRequirements). A new document needs one line here.
const DOCUMENTS = {
  BAR_COUNCIL_ID: { label: 'Bar Council enrolment certificate or ID', default: 'REQUIRED' },
  ID_PROOF: { label: 'Government-issued identity proof', default: 'REQUIRED' },
  CERTIFICATE_OF_PRACTICE: { label: 'Certificate of Practice', default: 'OPTIONAL' },
};
const DOCUMENT_TYPES = Object.keys(DOCUMENTS);
const REQUIREMENTS = ['REQUIRED', 'OPTIONAL', 'OFF'];
const DEFAULT_REQUIREMENTS = Object.fromEntries(Object.entries(DOCUMENTS).map(([type, d]) => [type, d.default]));
const MAX_PRACTICE_AREAS = 5;

const filled = (v) => typeof v === 'string' && v.trim() !== '';

// profile: camelCase fields of advocate_profiles plus `fullName`.
// practiceAreaCount: ACTIVE areas chosen. documents: [{ documentType, status }].
// requirements: { documentType: 'REQUIRED' | 'OPTIONAL' | 'OFF' }; only REQUIRED ones can be missing.
// forApproval: documents must be approved; for the applicant, sent is enough (not rejected).
const missingItems = ({ profile, practiceAreaCount, documents, requirements }, { forApproval = false } = {}) => {
  const missing = [];
  const need = (ok, code) => {
    if (!ok) missing.push(code);
  };
  need(filled(profile.fullName), 'FULL_NAME');
  need(filled(profile.barRegistrationNo), 'BAR_REGISTRATION_NO');
  need(filled(profile.stateBarCouncil), 'STATE_BAR_COUNCIL');
  need(Boolean(profile.enrolledOn), 'ENROLLED_ON');
  need(practiceAreaCount >= 1 && practiceAreaCount <= MAX_PRACTICE_AREAS, 'PRACTICE_AREAS');
  need(filled(profile.city), 'CITY');
  need(filled(profile.district), 'DISTRICT');
  need(filled(profile.state), 'STATE');
  need(Boolean(profile.offersInPerson || profile.offersOnline || profile.offersPhone), 'CONSULTATION_TYPE');
  need(!profile.offersInPerson || filled(profile.officeAddress), 'OFFICE_ADDRESS');
  for (const type of DOCUMENT_TYPES.filter((t) => requirements[t] === 'REQUIRED')) {
    const status = documents.find((d) => d.documentType === type)?.status;
    need(forApproval ? status === 'APPROVED' : Boolean(status) && status !== 'REJECTED', type);
  }
  return missing;
};

// What the app shows on the upload screen.
const documentList = (requirements) =>
  DOCUMENT_TYPES.filter((t) => requirements[t] !== 'OFF').map((documentType) => ({ documentType, label: DOCUMENTS[documentType].label, required: requirements[documentType] === 'REQUIRED' }));

module.exports = { DOCUMENT_TYPES, REQUIREMENTS, DEFAULT_REQUIREMENTS, documentList, MAX_PRACTICE_AREAS, missingItems };
