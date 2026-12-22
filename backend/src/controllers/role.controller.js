// Public role catalog (/api/roles) - read live from the roles table.
const roleService = require('../services/role.service');

const listRoles = async (req, res) => {
  res.json({ success: true, message: 'Application roles', data: { roles: await roleService.listRoleCatalog() } });
};

module.exports = { listRoles };
