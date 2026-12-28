// The signed-in user's own account (/api/users/me/*).
const userService = require('../services/user.service');
const roleService = require('../services/role.service');
const accountDeletion = require('../services/accountDeletion.service');
const pushService = require('../services/push.service');

const getMe = async (req, res) => {
  res.json({ success: true, message: 'Profile', data: await userService.getMe(req.auth.userId) });
};

const updateMe = async (req, res) => {
  const data = await userService.updateMe(req.auth.userId, req.validated.body);
  res.json({ success: true, message: 'Profile updated', data });
};

const changePassword = async (req, res) => {
  const data = await userService.changePassword(req.auth.userId, req.auth.sessionId, req.validated.body);
  res.json({ success: true, message: 'Password changed. Other devices have been signed out.', data });
};

const checkDeletion = async (req, res) => {
  res.json({ success: true, message: 'Account deletion check', data: await accountDeletion.check(req.auth.userId) });
};

const deleteAccount = async (req, res) => {
  const data = await accountDeletion.deleteAccount({ userId: req.auth.userId, confirmation: req.validated.body, req });
  res.json({ success: true, message: 'Your account has been deleted.', data });
};

const registerDevice = async (req, res) => {
  const device = await pushService.registerDevice({ userId: req.auth.userId, ...req.validated.body });
  res.json({ success: true, message: 'Device registered for notifications', data: { device } });
};

const removeDevice = async (req, res) => {
  const data = await pushService.removeDevice({ userId: req.auth.userId, deviceId: req.validated.params.deviceId });
  res.json({ success: true, message: 'Device removed', data });
};

const listRoleRequests = async (req, res) => {
  const { roles, activeRoles } = await roleService.getUserRoleState(req.auth.userId);
  res.json({ success: true, message: 'Your roles', data: { roles, activeRoles } });
};

const requestRole = async (req, res) => {
  const { roleKey, profile } = req.validated.body;
  const role = await roleService.requestRole(req.auth.userId, roleKey, profile);
  const message = role.status === 'ACTIVE' ? 'Role added' : 'Role requested. It will be active after admin approval.';
  res.status(201).json({ success: true, message, data: { role } });
};

// Only reachable when the user currently holds this role (requireRole in the route).
const getRoleWorkspace = async (req, res) => {
  const { roleKey } = req.validated.params;
  const profile = await roleService.getOwnRoleProfile(req.auth.userId, roleKey);
  res.json({ success: true, message: 'Role details', data: { roleKey, status: 'ACTIVE', profile } });
};

module.exports = {
  getMe,
  updateMe,
  changePassword,
  checkDeletion,
  deleteAccount,
  registerDevice,
  removeDevice,
  listRoleRequests,
  requestRole,
  getRoleWorkspace,
};
