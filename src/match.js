// Ranks seller listings for a demand. Only two service areas, so distance is approximate.
const AREA_KM = 18;

function distanceKm(a, b) {
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase() ? 0 : AREA_KM;
}

function rankListings(demand, listings) {
  const remaining = Math.max(0, demand.quantity - demand.fulfilled);
  if (!remaining) return [];
  return listings
    .map((l) => {
      const km = distanceKm(l.location, demand.location);
      const free = l.quantity - l.reserved;
      if (l.category !== demand.category || l.unit !== demand.unit || free <= 0 || km > Number(demand.radius_km)) return null;
      const material = l.item === demand.item ? 40 : 15;
      const quantity = Math.min(1, free / remaining) * 25;
      const price = Math.max(0, 25 - Math.max(0, (l.price - demand.price) / demand.price) * 100);
      return { listingId: l.id, sellerId: l.seller_id, km, score: Math.round(material + quantity + price + (km ? 5 : 10)) };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

module.exports = { rankListings, distanceKm };
