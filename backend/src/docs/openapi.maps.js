// OpenAPI paths for address search and the map pin (/api/maps). Merged by openapi.js.
const buildMapsDocs = ({ errorRef, commonAuthErrors }) => {
  const language = { name: 'language', in: 'query', schema: { type: 'string', enum: ['en', 'bn', 'hi'], default: 'en' }, description: 'Language of the address' };
  const sessionToken = {
    name: 'sessionToken',
    in: 'query',
    schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,36}$' },
    description: 'A UUID made by the app: the same one for every search and the final place request of ONE address, then a new one. Keeps the searches cheap.',
  };
  const address = {
    formattedAddress: '12 Lake Road, Kalighat, Kolkata, West Bengal 700029, India',
    addressLine1: '12 Lake Road',
    addressLine2: 'Kalighat',
    city: 'Kolkata',
    district: 'Kolkata',
    state: 'West Bengal',
    postalCode: '700029',
    countryCode: 'IN',
    latitude: 22.5151,
    longitude: 88.3535,
  };
  const ok = (description, message, data) => ({ description, content: { 'application/json': { example: { success: true, message, data } } } });
  const op = (summary, description, parameters, success, extra = {}) => ({
    get: {
      tags: ['Maps'],
      summary,
      description: `${description}\n\nRate limit: 60 requests / minute per user, counted instead of the general limit.`,
      security: [{ AppBearerAuth: [] }],
      parameters,
      responses: {
        200: success,
        400: errorRef('Validation error'),
        ...commonAuthErrors,
        ...extra,
        429: errorRef('Too many address searches (RATE_LIMITED)'),
        502: errorRef('MAPS_UNAVAILABLE: Google did not answer; let the user try again or type the address'),
        503: errorRef('MAPS_NOT_CONFIGURED: hide the search and let the user type the address'),
      },
    },
  });
  const point = (required) => [
    { name: 'lat', in: 'query', required, schema: { type: 'number', minimum: -90, maximum: 90 }, example: 22.5151 },
    { name: 'lng', in: 'query', required, schema: { type: 'number', minimum: -180, maximum: 180 }, example: 88.3535 },
  ];
  return {
    tags: [{ name: 'Maps', description: 'Address search and map pin for the app (Google, through the server)' }],
    paths: {
      '/api/maps/search': op(
        'Address suggestions while typing (India)',
        'Wait until the user stops typing for about 400 ms. Send `lat` and `lng` together to get nearer places first. At most 5 results.',
        [{ name: 'q', in: 'query', required: true, schema: { type: 'string', minLength: 3, maxLength: 150 }, example: 'Lake Road' }, sessionToken, ...point(false), language],
        ok('Suggestions', 'Addresses', { items: [{ placeId: 'ChIJZ_YISduC-DkRvCxsj-Yw40M', title: 'Lake Road', subtitle: 'Kalighat, Kolkata, West Bengal, India' }] })
      ),
      '/api/maps/places/{placeId}': op(
        'The chosen suggestion as address fields with its location',
        '`address` has the field names of `POST /api/customer/addresses` (leave out `formattedAddress` when saving). Let the user check and complete it: unknown fields are null.',
        [{ name: 'placeId', in: 'path', required: true, schema: { type: 'string' } }, sessionToken, language],
        ok('Address', 'Address', { address }),
        { 404: errorRef('PLACE_NOT_FOUND: search again') }
      ),
      '/api/maps/reverse': op(
        'Address of a map pin or GPS position',
        'Call it when the user lets go of the pin, not while it moves. `latitude` / `longitude` are the pin itself. `address` is null when nothing is known at this point: let the user type it.',
        [...point(true), language],
        ok('Address', 'Address', { address })
      ),
    },
  };
};

module.exports = { buildMapsDocs };
