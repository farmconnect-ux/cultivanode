import type { InputRequirementQuery, MatchedListing } from './types';

export interface CandidateListing {
  id: string;
  sellerId: string;
  sellerName: string;
  title: string;
  unit: string;
  basePriceKobo: number;
  availableQuantity: number;
  distanceKm: number;
  sellerRating: number;
  isVerifiedSeller: boolean;
}

export class BuyWhatINeedService {
  /**
   * Matches and ranks supplier listings against an agronomic input requirement.
   */
  static rankSuppliers(
    query: InputRequirementQuery,
    candidates: CandidateListing[]
  ): MatchedListing[] {
    const reqLower = query.requiredInput ? query.requiredInput.trim().toLowerCase() : '';
    const eligible = candidates.filter((c) => {
      const matchesKeyword = reqLower ? c.title.toLowerCase().includes(reqLower) : true;
      return matchesKeyword && c.availableQuantity >= query.requiredQuantity;
    });
    // Price is compared only between listings sold in the same unit.
    const priceRange = new Map<string, { min: number; max: number }>();
    for (const c of eligible) {
      const r = priceRange.get(c.unit);
      priceRange.set(c.unit, r ? { min: Math.min(r.min, c.basePriceKobo), max: Math.max(r.max, c.basePriceKobo) } : { min: c.basePriceKobo, max: c.basePriceKobo });
    }
    const scored = eligible
      .map((c) => {
        // Scoring formula:
        // Distance weight: 40 points (closer is higher)
        // Price weight: 30 points (lower price is higher)
        // Trust weight: 30 points (verified seller + rating)

        const maxDist = query.maxDistanceKm ?? 100;
        const distanceScore = Math.max(0, 40 * (1 - c.distanceKm / maxDist));

        // Rating score up to 20
        const ratingScore = (c.sellerRating / 5.0) * 20;

        // Verified seller bonus: 10 points
        const verificationScore = c.isVerifiedSeller ? 10 : 0;

        // Price: up to 30 points, cheapest of the same unit scores 30, dearest 0; one price only scores 30.
        const range = priceRange.get(c.unit)!;
        const priceScore = range.max > range.min ? 30 * ((range.max - c.basePriceKobo) / (range.max - range.min)) : 30;

        const totalScore = Math.round(distanceScore + ratingScore + verificationScore + priceScore);

        return {
          listingId: c.id,
          sellerId: c.sellerId,
          sellerName: c.sellerName,
          title: c.title,
          unit: c.unit as any,
          unitPriceKobo: c.basePriceKobo,
          availableQuantity: c.availableQuantity,
          distanceKm: c.distanceKm,
          score: Math.min(100, Math.max(0, totalScore)),
        };
      });

    return scored.sort((a, b) => b.score - a.score);
  }
}
