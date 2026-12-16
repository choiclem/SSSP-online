// Sprinkler or fire alarm: which technicians sign which JSAs.
// A technician signs a JSA when their trade matches the JSA's, or when either
// is "both" (a technician who does both, or a JSA for any job, e.g. ladders).
export const TRADES = { sprinkler: 'Sprinkler', alarm: 'Fire alarm', both: 'Both' };

// Technicians saved before trades existed count as sprinkler.
export const techTrade = (t) => (t && TRADES[t.trade] ? t.trade : 'sprinkler');

// A JSA with no trade set yet: "alarm" in its name, heading or task means
// fire alarm, anything else sprinkler.
export function jsaTrade(j) {
  if (j && TRADES[j.trade]) return j.trade;
  return /alarm/i.test(`${(j && j.title) || ''} ${(j && j.heading) || ''} ${(j && j.task) || ''}`) ? 'alarm' : 'sprinkler';
}

export function techFitsJsa(t, j) {
  const a = techTrade(t);
  const b = jsaTrade(j);
  return a === 'both' || b === 'both' || a === b;
}
