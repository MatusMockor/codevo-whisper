export function levenshtein(a: readonly string[], b: readonly string[], maxDistance?: number): number {
  let start = 0;
  let endA = a.length;
  let endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) {
    start += 1;
  }
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const lenA = endA - start;
  const lenB = endB - start;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;
  const limit = maxDistance ?? Math.max(lenA, lenB);
  if (Math.abs(lenA - lenB) > limit) {
    return limit + 1;
  }
  const inf = limit + 1;
  let previous = new Int32Array(lenB + 1);
  let current = new Int32Array(lenB + 1);
  for (let j = 0; j <= lenB; j += 1) {
    previous[j] = j;
  }
  for (let i = 1; i <= lenA; i += 1) {
    const low = Math.max(1, i - limit);
    const high = Math.min(lenB, i + limit);
    current[0] = i;
    if (low > 1) {
      current[low - 1] = inf;
    }
    let rowMin = inf;
    const charA = a[start + i - 1];
    for (let j = low; j <= high; j += 1) {
      const cost = charA === b[start + j - 1] ? 0 : 1;
      const del = (previous[j] ?? inf) + 1;
      const ins = (current[j - 1] ?? inf) + 1;
      const sub = (previous[j - 1] ?? inf) + cost;
      const best = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
      current[j] = best;
      if (best < rowMin) {
        rowMin = best;
      }
    }
    if (high < lenB) {
      current[high + 1] = inf;
    }
    if (rowMin > limit) {
      return inf;
    }
    const swapped = previous;
    previous = current;
    current = swapped;
  }
  return previous[lenB] ?? inf;
}
