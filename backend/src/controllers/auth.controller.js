// Mobile-app user authentication endpoints (/api/auth/*).
const authService = require('../services/auth/auth.service');
const userService = require('../services/user.service');

const register = async (req, res) => {
  const data = await authService.register(req.validated.body, req);
  res.status(201).json({ success: true, message: 'Registration successful', data });
};

const login = async (req, res) => {
  const data = await authService.login(req.validated.body, req);
  res.json({ success: true, message: 'Login successful', data });
};

// Same response as login: { user, roles, activeRoles, tokens }.
const googleLogin = async (req, res) => {
  const data = await authService.loginWithGoogle(req.validated.body, req);
  res.json({ success: true, message: 'Login successful', data });
};

const refresh = async (req, res) => {
  const data = await authService.refresh(req.validated.body.refreshToken, req);
  res.json({ success: true, message: 'Token refreshed', data });
};

const logout = async (req, res) => {
  await authService.logout(req.auth);
  res.json({ success: true, message: 'Logged out' });
};

const logoutAll = async (req, res) => {
  const data = await authService.logoutAll(req.auth);
  res.json({ success: true, message: 'Logged out from all devices', data });
};

const me = async (req, res) => {
  const { user, roles, activeRoles } = await userService.getMe(req.auth.userId);
  res.json({ success: true, message: 'Current user', data: { user, roles, activeRoles, selectedRole: req.selectedRole || null } });
};

module.exports = { register, login, googleLogin, refresh, logout, logoutAll, me };
