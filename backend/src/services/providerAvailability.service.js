// Provider availability (/api/provider/availability), table `provider_availability`.
//
// Stored state (set by the provider):
//   is_online            Online / Offline switch in the app
//   availability_status  AVAILABLE / BUSY (meaningful only while online)
//   last_seen_at         set by every change and by the heartbeat
//
// Effective state (what customers see), see discovery/ranking.deriveAvailability:
//   no row, Offline, or no heartbeat for longer than onlineTtlSeconds -> OFFLINE
//   otherwise AVAILABLE or BUSY.
// The app should send POST /heartbeat while online, every
// `heartbeatIntervalSeconds` (half the TTL, at most 120 s).
//
// last_seen_at is always written with the API server clock (never the database
// DEFAULT), so the TTL comparison uses one clock.
const { getPrisma } = require('../config/prisma');
const { getProviderProfile } = require('./providerListing.service');
const { getDiscoverySettings } = require('./discovery/settingsStore');
const { deriveAvailability } = require('./discovery/ranking');

const STATE_SELECT = { isOnline: true, availabilityStatus: true, lastSeenAt: true };

const heartbeatInterval = (ttl) => Math.max(30, Math.min(120, Math.floor(ttl / 2)));

const toStateDto = (row, now, ttl) => {
  const effective = deriveAvailability(row, now, ttl);
  return {
    isOnline: Boolean(row && row.isOnline),
    availabilityStatus: row ? row.availabilityStatus : 'AVAILABLE',
    effectiveStatus: effective.status, // AVAILABLE | BUSY | OFFLINE (what customers see)
    lastSeenAt: row && row.lastSeenAt ? row.lastSeenAt : null,
    onlineTtlSeconds: ttl,
    heartbeatIntervalSeconds: heartbeatInterval(ttl),
  };
};

const context = async (userId, deps) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  const { settings } = await (deps.getSettings || getDiscoverySettings)({ prisma });
  const now = deps.now ? deps.now() : new Date();
  return { prisma, profile, ttl: settings.onlineTtlSeconds, now };
};

const get = async ({ userId }, deps = {}) => {
  const { prisma, profile, ttl, now } = await context(userId, deps);
  const row = await prisma.providerAvailability.findUnique({ where: { providerId: profile.id }, select: STATE_SELECT });
  return toStateDto(row, now, ttl);
};

// data: { isOnline?, availabilityStatus? } (at least one, validated by the route).
// The first change creates the row (default AVAILABLE).
const update = async ({ userId, data }, deps = {}) => {
  const { prisma, profile, ttl, now } = await context(userId, deps);
  const changes = { lastSeenAt: now };
  if (data.isOnline !== undefined) changes.isOnline = data.isOnline;
  if (data.availabilityStatus !== undefined) changes.availabilityStatus = data.availabilityStatus;
  const row = await prisma.providerAvailability.upsert({
    where: { providerId: profile.id },
    create: { providerId: profile.id, isOnline: false, availabilityStatus: 'AVAILABLE', ...changes },
    update: changes,
    select: STATE_SELECT,
  });
  return toStateDto(row, now, ttl);
};

// Keeps an ONLINE provider online. An offline provider (or one that never set
// availability) is not switched on by a heartbeat: nothing is written.
const heartbeat = async ({ userId }, deps = {}) => {
  const { prisma, profile, ttl, now } = await context(userId, deps);
  const result = await prisma.providerAvailability.updateMany({
    where: { providerId: profile.id, isOnline: true },
    data: { lastSeenAt: now },
  });
  const row = await prisma.providerAvailability.findUnique({ where: { providerId: profile.id }, select: STATE_SELECT });
  return { accepted: result.count === 1, ...toStateDto(row, now, ttl) };
};

module.exports = { get, update, heartbeat, heartbeatInterval, toStateDto };
