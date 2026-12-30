// Address search and map pin (/api/maps ...).
const { z } = require('./common');
const { latitude, longitude, isNullIsland } = require('./geo');

const language = z.enum(['en', 'bn', 'hi'], { error: 'language must be en, bn or hi' }).default('en');
// Made by the app: the same value while one address is searched, a new one for the next.
const sessionToken = z.string().regex(/^[A-Za-z0-9_-]{8,36}$/, 'sessionToken must be 8-36 letters, digits, _ or -').optional();

const searchQuery = z
  .strictObject({
    q: z.string({ error: 'q is required' }).trim().min(3, 'Type at least 3 characters').max(150, 'q is too long'),
    sessionToken,
    lat: latitude({ coerce: true }).optional(),
    lng: longitude({ coerce: true }).optional(),
    language,
  })
  .refine((v) => (v.lat === undefined) === (v.lng === undefined), { path: ['lng'], message: 'lat and lng must be sent together' });

const placeParams = z.strictObject({ placeId: z.string().regex(/^[A-Za-z0-9_-]{10,400}$/, 'placeId is not valid') });
const placeQuery = z.strictObject({ sessionToken, language });

const reverseQuery = z
  .strictObject({ lat: latitude({ coerce: true }), lng: longitude({ coerce: true }), language })
  .refine((v) => !isNullIsland(v.lat, v.lng), { path: ['lat'], message: 'latitude 0, longitude 0 is not a valid location' });

module.exports = { searchQuery, placeParams, placeQuery, reverseQuery };
