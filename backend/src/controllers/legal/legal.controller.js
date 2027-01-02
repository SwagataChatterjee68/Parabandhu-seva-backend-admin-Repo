// /api/legal and /api/advocate/onboarding: what every user and every applicant can call.
const express = require('express');
const settings = require('../../services/legal/legalSettings.store');
const practiceAreas = require('../../services/legal/practiceArea.service');
const profiles = require('../../services/legal/advocateProfile.service');
const documents = require('../../services/legal/advocateDocument.service');

const ok = (res, message, data) => res.json({ success: true, message, data });

const getConfig = async (req, res) => ok(res, 'Legal Services', await settings.publicConfig());
const listPracticeAreas = async (req, res) => ok(res, 'Practice areas', await practiceAreas.listActive());

const getOnboarding = async (req, res) => ok(res, 'Your application', await profiles.getOnboarding({ userId: req.auth.userId }));
const saveProfile = async (req, res) => ok(res, 'Profile saved', await profiles.saveProfile({ userId: req.auth.userId, data: req.validated.body }));
const savePracticeAreas = async (req, res) =>
  ok(res, 'Practice areas saved', await profiles.savePracticeAreas({ userId: req.auth.userId, ...req.validated.body }));

// Before the file is read, so nothing is received while uploads are off.
const requireUploadsOpen = async (req, res, next) => {
  await settings.assertUploadsOpen();
  next();
};
// The request body is the file itself.
const readDocument = express.raw({ type: ['application/pdf', 'image/*', 'application/octet-stream'], limit: documents.MAX_BYTES });
const saveDocument = async (req, res) =>
  ok(res, 'Document sent for review', await documents.save({ userId: req.auth.userId, ...req.validated.params, body: req.body }));

module.exports = { getConfig, listPracticeAreas, getOnboarding, saveProfile, savePracticeAreas, requireUploadsOpen, readDocument, saveDocument };
