// /api/legal-complaints (client) and /api/admin/legal/complaints (admin).
const complaints = require('../../services/legal/complaint.service');

const ok = (res, message, data, status = 200) => res.status(status).json({ success: true, message, data });
const input = (req) => ({ ...req.validated.query, ...req.validated.params });
const own = (req) => ({ ...input(req), userId: req.auth.userId });

const create = async (req, res) => ok(res, 'Complaint sent', await complaints.create({ userId: req.auth.userId, data: req.validated.body }), 201);
const listOwn = async (req, res) => ok(res, 'Complaints', await complaints.listOwn(own(req)));
const getOwn = async (req, res) => ok(res, 'Complaint', await complaints.getOwn(own(req)));

const listForAdmin = async (req, res) => ok(res, 'Complaints', await complaints.listForAdmin(input(req)));
const getForAdmin = async (req, res) => ok(res, 'Complaint', await complaints.getForAdmin(input(req)));
const setStatus = async (req, res) => ok(res, 'Complaint saved', await complaints.setStatus({ ...input(req), ...req.validated.body, admin: req.admin, req }));

module.exports = { create, listOwn, getOwn, listForAdmin, getForAdmin, setStatus };
