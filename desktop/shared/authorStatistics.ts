interface AuthorRatingStats {
  mean: number | null;
  deviation: number | null;
  distribution: number[];
  tier: "low" | "middle" | "high" | null;
  stability: "concentrated" | "varied" | "split" | null;
}

export function authorRatingTier(mean: number): NonNullable<AuthorRatingStats["tier"]> {
  return mean < 6 ? "low" : mean < 8 ? "middle" : "high";
}

export function authorRatingStats(
  ratings: readonly (number | null | undefined)[],
): AuthorRatingStats {
  const validRatings: number[] = [];
  const distribution = new Array<number>(10).fill(0);

  for (const rating of ratings) {
    if (
      typeof rating !== "number" ||
      !Number.isFinite(rating) ||
      rating < 0 ||
      rating > 10
    ) {
      continue;
    }

    validRatings.push(rating);
    const bin = Math.min(10, Math.max(1, Math.round(rating)));
    distribution[bin - 1] += 1;
  }

  if (validRatings.length === 0) {
    return {
      mean: null,
      deviation: null,
      distribution,
      tier: null,
      stability: null,
    };
  }

  const mean =
    validRatings.reduce((sum, rating) => sum + rating, 0) /
    validRatings.length;
  const variance =
    validRatings.reduce((sum, rating) => sum + (rating - mean) ** 2, 0) /
    validRatings.length;
  const deviation = Math.sqrt(variance);

  const tier = authorRatingTier(mean);

  const stability: AuthorRatingStats["stability"] =
    validRatings.length < 2
      ? null
      : deviation < 1
        ? "concentrated"
        : deviation < 2
          ? "varied"
          : "split";

  return { mean, deviation, distribution, tier, stability };
}
