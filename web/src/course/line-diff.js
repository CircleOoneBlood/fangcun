// Compare source lines. Long inputs keep their common ends and fall back to a
// replacement in the middle when aligning every pair would be too expensive.
export function compareLines(before, after) {
  const left = before == null ? [] : before.split('\n');
  const right = after == null ? [] : after.split('\n');
  let start = 0, end = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) start++;
  while (end < left.length - start && end < right.length - start && left[left.length-1-end] === right[right.length-1-end]) end++;
  const a = left.slice(start, left.length - end), b = right.slice(start, right.length - end);
  const lines = left.slice(0, start).map(text => ({kind: 'same', text}));
  if (a.length && b.length && (a.length + 1) * (b.length + 1) <= 250000) {
    const width = b.length + 1;
    const lengths = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        const at = i * width + j;
        lengths[at] = a[i] === b[j] ? 1 + lengths[at + width + 1] : Math.max(lengths[at + width], lengths[at + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        lines.push({kind: 'same', text: a[i++]}); j++;
      } else if (i < a.length && (j === b.length || lengths[(i+1)*width+j] >= lengths[i*width+j+1])) {
        lines.push({kind: 'remove', text: a[i++]});
      } else {
        lines.push({kind: 'add', text: b[j++]});
      }
    }
  } else {
    for (const text of a) lines.push({kind: 'remove', text});
    for (const text of b) lines.push({kind: 'add', text});
  }
  for (let i = left.length - end; i < left.length; i++) lines.push({kind: 'same', text: left[i]});
  return lines;
}
