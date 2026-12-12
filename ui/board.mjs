export const rows = 8;
export const columns = 4;

export function fits(place, occupied) {
  if (!place) return false;
  const { row, column, span } = place;
  return Number.isInteger(row) && row >= 0 && row < rows &&
    Number.isInteger(column) && column >= 0 && [1, 2].includes(span) &&
    column + span <= columns && occupied.every(other =>
      other.row !== row || other.column + other.span <= column || column + span <= other.column);
}

export function arrange(strips, layout, airports) {
  const codes = new Set(airports.map(code => code.toUpperCase()));
  const visible = new Map();
  const waiting = [];
  let changed = false;
  for (const strip of strips.values()) {
    if (codes.size && !codes.has(strip.arrival) && !codes.has(strip.departure)) continue;
    const saved = layout.get(strip.callsign);
    if (fits(saved, [...visible.values()])) visible.set(strip.callsign, saved);
    else waiting.push(strip.callsign);
  }
  let overflow = 0;
  for (const callsign of waiting) {
    let row = 0;
    while (row < rows && !fits({ row, column: 3, span: 1 }, [...visible.values()])) row++;
    if (row === rows) { overflow++; continue; }
    const place = { row, column: 3, span: 1 };
    layout.set(callsign, place);
    visible.set(callsign, place);
    changed = true;
  }
  return { visible, changed, overflow };
}
