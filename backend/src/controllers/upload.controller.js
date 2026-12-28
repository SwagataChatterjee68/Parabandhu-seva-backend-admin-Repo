// Profile photo and provider documents (services/upload.service.js).
const express = require('express');
const uploads = require('../services/upload.service');

// The request body is the image file itself.
const readImage = express.raw({ type: ['image/*', 'application/octet-stream'], limit: '5mb' });

const saveAvatar = async (req, res) => {
  res.json({ success: true, message: 'Profile photo saved', data: await uploads.saveAvatar({ userId: req.auth.userId, body: req.body }) });
};
const removeAvatar = async (req, res) => {
  res.json({ success: true, message: 'Profile photo removed', data: await uploads.removeAvatar({ userId: req.auth.userId }) });
};
const listOwnDocuments = async (req, res) => {
  res.json({ success: true, message: 'Your documents', data: await uploads.listOwnDocuments({ userId: req.auth.userId }) });
};
const saveDocument = async (req, res) => {
  const data = await uploads.saveDocument({ userId: req.auth.userId, documentType: req.validated.params.documentType, body: req.body });
  res.json({ success: true, message: 'Document sent for review', data });
};

const listForAdmin = async (req, res) => {
  res.json({ success: true, message: 'Provider documents', data: await uploads.listForAdmin(req.validated.params) });
};
const linkForAdmin = async (req, res) => {
  res.json({ success: true, message: 'Document link', data: await uploads.linkForAdmin({ ...req.validated.params, admin: req.admin, req }) });
};
const decide = async (req, res) => {
  const data = await uploads.decide({ ...req.validated.params, ...req.validated.body, reviewerUserId: req.auth.userId, admin: req.admin, req });
  res.json({ success: true, message: 'Decision saved', data });
};

module.exports = { readImage, saveAvatar, removeAvatar, listOwnDocuments, saveDocument, listForAdmin, linkForAdmin, decide };
