// Statuses of a case, who may change them (design section 8.2), and case types.
// Pure functions, no database.
//
//   PROPOSED -> ACTIVE <-> ON_HOLD -> CLOSED
//   PROPOSED -> DECLINED | WITHDRAWN
const ApiError = require('../../utils/ApiError');

// The kind of work. The category is the practice area, which the admin manages.
const CASE_TYPES = ['COURT_CASE', 'LEGAL_NOTICE', 'DOCUMENT_WORK', 'ADVICE', 'SETTLEMENT', 'OTHER'];

const WRITABLE = ['ACTIVE', 'ON_HOLD'];
const OPEN = ['PROPOSED', ...WRITABLE];

const ACTIONS = {
  ACCEPT: { roles: ['CLIENT'], from: ['PROPOSED'], to: 'ACTIVE', event: 'ACCEPTED' },
  DECLINE: { roles: ['CLIENT'], from: ['PROPOSED'], to: 'DECLINED', event: 'DECLINED' },
  WITHDRAW: { roles: ['ADVOCATE'], from: ['PROPOSED'], to: 'WITHDRAWN', event: 'WITHDRAWN' },
  HOLD: { roles: ['ADVOCATE'], from: ['ACTIVE'], to: 'ON_HOLD', event: 'ON_HOLD' },
  RESUME: { roles: ['ADVOCATE'], from: ['ON_HOLD'], to: 'ACTIVE', event: 'RESUMED' },
  CLOSE: { roles: ['ADVOCATE', 'CLIENT'], from: WRITABLE, to: 'CLOSED', event: 'CLOSED' },
};

const isFinal = (status) => !OPEN.includes(status);
const availableActions = (status, side) => Object.keys(ACTIONS).filter((a) => ACTIONS[a].roles.includes(side) && ACTIONS[a].from.includes(status));

const assertAction = (action, status, side) => {
  if (!availableActions(status, side).includes(action)) throw new ApiError(409, `This is not possible: the case is ${status}`, { status }, 'INVALID_TRANSITION');
  return ACTIONS[action];
};
// Hearings, notes, documents and details: only in an accepted case that is not closed.
const assertWritable = (status) => {
  if (isFinal(status)) throw new ApiError(409, 'This case is closed and can only be read', { status }, 'CASE_CLOSED');
  if (!WRITABLE.includes(status)) throw new ApiError(409, 'The client has not accepted this case yet', { status }, 'CASE_NOT_ACCEPTED');
};

module.exports = { CASE_TYPES, WRITABLE, OPEN, ACTIONS, isFinal, availableActions, assertAction, assertWritable };
