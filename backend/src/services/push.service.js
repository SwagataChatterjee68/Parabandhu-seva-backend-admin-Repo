// Push notifications (Firebase Cloud Messaging) to ONE user's own devices.
//
//   registerDevice / removeDevice - /api/users/me/devices. A device token belongs to the
//     account that registered it last (the same phone can be used by another account later).
//   sendToUser - best effort, never throws. Sends only while the user still has a live app
//     session, so a signed-out or suspended account gets nothing. Tokens that Firebase
//     reports as gone are deleted.
//
// Messages to everybody (government job notices) use a topic: govtNoticePush.service.js.
const ApiError = require('../utils/ApiError');
const config = require('../config/env');
const { getPrisma } = require('../config/prisma');
const firebase = require('../config/firebase');

const MAX_DEVICES = 10; // per user; the least recently seen ones are dropped
const GONE = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']);

const toDto = (d) => ({ id: Number(d.id), deviceType: d.deviceType, lastSeenAt: d.lastSeenAt });

const registerDevice = async ({ userId, deviceToken, deviceType }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const owner = BigInt(userId);
  const fields = { userId: owner, deviceType, lastSeenAt: new Date() };
  const save = () => prisma.userDevice.upsert({ where: { deviceToken }, create: { deviceToken, ...fields }, update: fields });
  let device;
  try {
    device = await save();
  } catch (err) {
    if (err.code !== 'P2002') throw err; // the same token registered twice at once: now it exists
    device = await save();
  }
  const extra = await prisma.userDevice.findMany({
    where: { userId: owner },
    orderBy: [{ lastSeenAt: 'desc' }, { id: 'desc' }],
    skip: MAX_DEVICES,
    take: 100,
    select: { id: true },
  });
  if (extra.length) await prisma.userDevice.deleteMany({ where: { userId: owner, id: { in: extra.map((d) => d.id) } } });
  return toDto(device);
};

const removeDevice = async ({ userId, deviceId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const r = await prisma.userDevice.deleteMany({ where: { id: BigInt(deviceId), userId: BigInt(userId) } });
  if (!r.count) throw new ApiError(404, 'Device not found', undefined, 'DEVICE_NOT_FOUND');
  return { id: Number(deviceId), deleted: true };
};

const logFailure = (err) => {
  // Codes only: never tokens, credentials or Firebase's message text.
  if (!config.isTest) console.error(`[push] not sent: ${err.reason || err.code || err.name}`);
};

// data: FCM accepts string values only. Resolves to the number of devices reached.
const sendToUser = async ({ userId, title, body, data = {}, channelId }, deps = {}) => {
  const send = deps.send || firebase.sendMessage;
  try {
    const prisma = deps.prisma || getPrisma();
    const owner = BigInt(userId);
    const devices = await prisma.userDevice.findMany({ where: { userId: owner }, select: { id: true, deviceToken: true } });
    if (!devices.length) return 0;
    const session = await prisma.authSession.findFirst({
      where: { userId: owner, sessionType: 'APP', revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    if (!session) return 0;

    const strings = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)]));
    const sent = await Promise.all(
      devices.map(async (device) => {
        try {
          await send({
            token: device.deviceToken,
            notification: { title, body },
            data: strings,
            android: { priority: 'high', notification: { channelId } },
            apns: { payload: { aps: { sound: 'default' } } },
          });
          return true;
        } catch (err) {
          if (GONE.has(err.code)) await prisma.userDevice.deleteMany({ where: { id: device.id } }).catch(logFailure);
          else logFailure(err);
          return false;
        }
      })
    );
    return sent.filter(Boolean).length;
  } catch (err) {
    logFailure(err);
    return 0;
  }
};

module.exports = { MAX_DEVICES, registerDevice, removeDevice, sendToUser };
