export type BucketLimits = { capacity: number; perSecond: number };

type Bucket = { tokens: number; updatedAt: number };

export class KeyedTokenBucket {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly clock: () => number,
    private readonly limits: BucketLimits,
  ) {}

  take(key: string, amount = 1): boolean {
    const now = this.clock();
    const bucket = this.buckets.get(key);
    let available = this.limits.capacity;
    if (bucket !== undefined) {
      available = Math.min(this.limits.capacity, bucket.tokens + (Math.max(0, now - bucket.updatedAt) / 1000) * this.limits.perSecond);
    }
    if (amount > available) {
      return false;
    }
    if (bucket !== undefined) {
      bucket.tokens = available - amount;
      bucket.updatedAt = now;
      return true;
    }
    if (this.buckets.size >= 64) {
      this.prune(now);
    }
    this.buckets.set(key, { tokens: available - amount, updatedAt: now });
    return true;
  }

  available(key: string): number {
    const bucket = this.buckets.get(key);
    if (bucket === undefined) {
      return this.limits.capacity;
    }
    const refilled = bucket.tokens + (Math.max(0, this.clock() - bucket.updatedAt) / 1000) * this.limits.perSecond;
    if (refilled >= this.limits.capacity) {
      this.buckets.delete(key);
      return this.limits.capacity;
    }
    return refilled;
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      const refilled = bucket.tokens + (Math.max(0, now - bucket.updatedAt) / 1000) * this.limits.perSecond;
      if (refilled >= this.limits.capacity) {
        this.buckets.delete(key);
      }
    }
  }
}
