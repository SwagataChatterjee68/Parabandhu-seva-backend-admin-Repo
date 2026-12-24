// Push notification (Firebase Cloud Messaging) for a published Government Jobs & Exams notice.
//
// ONE message goes to an FCM topic; Firebase delivers it to every device whose app has
// subscribed to that topic, signed in or not. No device tokens are stored here.
//
//   * A notice is announced once: `notified_at` is claimed with a conditional UPDATE before
//     sending, and released again when sending fails (so an admin can retry).
//   * Never throws: a Firebase problem must not undo or block publishing.
//   * If Firebase is slow, the admin gets PENDING and sending finishes in the background.
const { getPrisma } = require('../config/prisma');
const config = require('../config/env');
const firebase = require('../config/firebase');
const { tryWriteAuditLog } = require('./audit.service');

const PUSH_TYPE = 'GOVT_JOB_NOTICE';
const ANDROID_CHANNEL = 'govt_jobs';
const WAIT_MS = 8000;
const TITLE_MAX = 120;

const TITLE_PREFIX = {
  RECRUITMENT: 'New govt job',
  ADMIT_CARD: 'Admit card out',
  RESULT: 'Result out',
  EXAM_DATE: 'Exam date announced',
  SYLLABUS: 'Syllabus out',
  ANSWER_KEY: 'Answer key out',
  OTHER: 'New update',
};

const MESSAGES = {
  SENT: 'Notification sent to app users.',
  PENDING: 'The notification is still being sent.',
  ALREADY_SENT: 'App users were already notified about this notice.',
  NOT_PUBLISHED: 'Only a published notice can be announced.',
  NOT_CONFIGURED: 'Notification not sent: Firebase is not set up on the server.',
  SEND_FAILED: 'Notification not sent. Please try again.',
};

const result = (status, reason, notifiedAt = null) => ({ status, reason, message: MESSAGES[reason], notifiedAt });

const formatDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const shorten = (text, max) => {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text;
};

const buildMessage = (notice, topic) => {
  const date =
    notice.noticeType === 'RECRUITMENT' && notice.lastDate
      ? `Last date: ${formatDate(notice.lastDate)}`
      : notice.examDate && `Exam: ${formatDate(notice.examDate)}`;
  return {
    topic,
    notification: {
      title: shorten(`${TITLE_PREFIX[notice.noticeType] ?? TITLE_PREFIX.OTHER}: ${notice.title}`, TITLE_MAX),
      body: [notice.organization, date].filter(Boolean).join(' · '),
    },
    // FCM data values must be strings. The app opens the notice from noticePublicId.
    data: { type: PUSH_TYPE, noticePublicId: notice.publicId, noticeType: notice.noticeType },
    android: { priority: 'high', notification: { channelId: ANDROID_CHANNEL } },
    apns: { payload: { aps: { sound: 'default' } } },
  };
};

const logFailure = (err) => {
  // Codes only: never credentials or Firebase's message text.
  if (!config.isTest) console.error(`[push] govt notice not sent: ${err.reason || err.code || err.name}`);
};

const announce = async ({ admin, publicId, req }, deps = {}) => {
  const send = deps.send || firebase.sendMessage;
  const audit = deps.audit || tryWriteAuditLog;
  const waitMs = deps.waitMs ?? WAIT_MS;
  let prisma;
  let notice;
  const notifiedAt = new Date();
  try {
    prisma = deps.prisma || getPrisma();
    notice = await prisma.govtJobNotice.findUnique({ where: { publicId } });
    if (!notice || notice.status !== 'PUBLISHED') return result('SKIPPED', 'NOT_PUBLISHED');
    const claimed = await prisma.govtJobNotice.updateMany({ where: { id: notice.id, status: 'PUBLISHED', notifiedAt: null }, data: { notifiedAt } });
    if (claimed.count !== 1) return result('SKIPPED', 'ALREADY_SENT', notice.notifiedAt ?? null);
  } catch (err) {
    logFailure(err);
    return result('FAILED', 'SEND_FAILED');
  }

  const deliver = async () => {
    try {
      await send(buildMessage(notice, config.firebase.govtJobsTopic));
    } catch (err) {
      logFailure(err);
      try {
        await prisma.govtJobNotice.updateMany({ where: { id: notice.id }, data: { notifiedAt: null } });
      } catch (releaseErr) {
        logFailure(releaseErr);
      }
      return result('FAILED', err instanceof firebase.FirebaseConfigError ? 'NOT_CONFIGURED' : 'SEND_FAILED');
    }
    await audit({
      adminUserId: admin?.adminUserId ?? null,
      action: 'GOVT_NOTICE_PUSH_SENT',
      targetType: 'govt_job_notice',
      targetId: Number(notice.id),
      req,
      metadata: { publicId, noticeType: notice.noticeType },
    });
    return result('SENT', 'SENT', notifiedAt);
  };

  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(() => resolve(result('PENDING', 'PENDING', notifiedAt)), waitMs);
  });
  try {
    return await Promise.race([deliver(), slow]);
  } finally {
    clearTimeout(timer);
  }
};

module.exports = { PUSH_TYPE, buildMessage, announce };
