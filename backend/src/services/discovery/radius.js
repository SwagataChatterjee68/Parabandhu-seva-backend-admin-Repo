// Radius expansion (pure). With initial 30, step 10, max 60 the allowed search
// radii are [30, 40, 50, 60]. The maximum is always the last value, even when
// the steps do not land on it exactly (e.g. 30, step 25, max 60 -> [30, 55, 60]).
//
// Automatic mode: the server measures the distance of every eligible listing up
// to the maximum radius, then uses the SMALLEST allowed radius that holds at
// least `minResultsBeforeExpand` listings. If none does, it uses the maximum
// and returns whatever was found.
//
// Rings: a client that wants only the listings added by a wider search sends
// minDistanceKm = the previous radius; results are then previous < d <= radius,
// so no listing is returned twice across expansions.
const round2 = (v) => Math.round(v * 100) / 100;

const allowedRadii = ({ initialRadiusKm, radiusStepKm, maxRadiusKm }) => {
  const out = [];
  // Validated settings always have step > 0; this guard only prevents an
  // endless loop if unvalidated values ever reach this function.
  if (!(radiusStepKm > 0)) return initialRadiusKm < maxRadiusKm ? [round2(initialRadiusKm), round2(maxRadiusKm)] : [round2(maxRadiusKm)];
  for (let k = 0; ; k += 1) {
    const r = round2(initialRadiusKm + k * radiusStepKm);
    if (r >= maxRadiusKm) break;
    out.push(r);
  }
  out.push(round2(maxRadiusKm));
  return out;
};

// A requested radius snaps UP to the next allowed value, capped at the maximum.
const snapRadius = (requestedKm, settings) => {
  const radii = allowedRadii(settings);
  return radii.find((r) => r >= requestedKm) ?? radii[radii.length - 1];
};

// distancesKm: distances of eligible listings within the maximum radius.
const pickAutoRadius = (distancesKm, settings) => {
  const radii = allowedRadii(settings);
  for (const r of radii) {
    const count = distancesKm.reduce((n, d) => (d <= r ? n + 1 : n), 0);
    if (count >= settings.minResultsBeforeExpand) return r;
  }
  return radii[radii.length - 1];
};

const nextRadius = (currentKm, settings) => {
  const radii = allowedRadii(settings);
  return radii.find((r) => r > currentKm) ?? null;
};

// Search metadata returned with every discovery response.
const searchMeta = (radiusKm, settings, minDistanceKm = 0) => ({
  radiusKm,
  minDistanceKm,
  initialRadiusKm: settings.initialRadiusKm,
  maxRadiusKm: settings.maxRadiusKm,
  nextRadiusKm: nextRadius(radiusKm, settings),
  expanded: radiusKm > settings.initialRadiusKm,
  allowedRadiiKm: allowedRadii(settings),
});

module.exports = { allowedRadii, snapRadius, pickAutoRadius, nextRadius, searchMeta };
