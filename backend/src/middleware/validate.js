// Request validation middleware (Zod).
//   router.post('/login', validate({ body: loginSchema }), controller)
// Valid, cleaned data is placed in req.validated.body / .params / .query.
// Controllers must read from req.validated - never from req.body directly -
// so unexpected fields can never reach the database (mass-assignment protection).
const ApiError = require('../utils/ApiError');

const formatIssues = (issues) =>
  issues.map((issue) => {
    const field = issue.path && issue.path.length ? issue.path.join('.') : undefined;
    if (issue.code === 'unrecognized_keys') {
      return { field: field || '(body)', message: `Unexpected field(s): ${issue.keys.join(', ')}` };
    }
    return { field: field || '(body)', message: issue.message };
  });

const validate = (schemas) => (req, res, next) => {
  req.validated = req.validated || {};
  for (const part of ['params', 'query', 'body']) {
    if (!schemas[part]) continue;
    const input = part === 'body' ? (req.body === undefined ? {} : req.body) : req[part];
    const result = schemas[part].safeParse(input);
    if (!result.success) {
      return next(new ApiError(400, 'Validation failed', formatIssues(result.error.issues), 'VALIDATION_ERROR'));
    }
    req.validated[part] = result.data;
  }
  return next();
};

module.exports = { validate, formatIssues };
