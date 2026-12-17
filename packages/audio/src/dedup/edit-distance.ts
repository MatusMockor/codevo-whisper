export function editDistance(a: string, b: string): number {
  let start = 0;
  let endA = a.length;
  let endB = b.length;
  while (start < endA && start < endB && a.charCodeAt(start) === b.charCodeAt(start)) {
    start += 1;
  }
  while (endA > start && endB > start && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) {
    endA -= 1;
    endB -= 1;
  }
  const lenA = endA - start;
  const lenB = endB - start;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;
  let previous = new Int32Array(lenB + 1);
  let current = new Int32Array(lenB + 1);
  for (let j = 0; j <= lenB; j += 1) {
    previous[j] = j;
  }
  for (let i = 1; i <= lenA; i += 1) {
    current[0] = i;
    const codeA = a.charCodeAt(start + i - 1);
    for (let j = 1; j <= lenB; j += 1) {
      const del = (previous[j] ?? 0) + 1;
      const ins = (current[j - 1] ?? 0) + 1;
      const sub = (previous[j - 1] ?? 0) + (codeA === b.charCodeAt(start + j - 1) ? 0 : 1);
      current[j] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
    }
    const swapped = previous;
    previous = current;
    current = swapped;
  }
  return previous[lenB] ?? 0;
}
