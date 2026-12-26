// Single source of truth for plan limits — checked server-side before every
// search starts. Never trust a client-sent tier or ai_mode flag; always look
// the user's subscription up in the DB.

// Full universal option lists — the UI always shows all of these, but greys
// out / labels the ones above the caller's tier so upgrading feels concrete
// ("this exact option unlocks on Pro") instead of options just disappearing.
const ALL_RADIUS_OPTIONS_KM = [1, 2, 5, 10, 20, 50];
const ALL_COUNT_OPTIONS = [3, 6, 10, 20, 30, 40, 50];

const TIERS = {
  free: {
    label: 'Free',
    price: 0,
    lifetimeSearches: 5,   // total, ever — not per month
    monthlySearches: null,
    maxRadiusKm: 5,
    radiusOptions: [1, 2, 5],
    maxCount: 6,
    countOptions: [3, 6],
    researchRoundsPerSearch: 3,
    aiSearchesPerMonth: 0,  // no AI for free
    findMore: false,        // "skip businesses I've already found" across past searches
  },
  starter: {
    label: 'Starter',
    price: 9,
    lifetimeSearches: null,
    monthlySearches: 60,
    maxRadiusKm: 20,
    radiusOptions: [1, 2, 5, 10, 20],
    maxCount: 20,
    countOptions: [3, 6, 10, 20],
    researchRoundsPerSearch: 5,
    aiSearchesPerMonth: 5,
    findMore: true,
  },
  pro: {
    label: 'Pro',
    price: 19.99,
    lifetimeSearches: null,
    monthlySearches: 150,
    maxRadiusKm: 50,
    radiusOptions: [1, 2, 5, 10, 20, 50],
    maxCount: 50,
    countOptions: [3, 6, 10, 20, 30, 40, 50],
    researchRoundsPerSearch: 20,  // server-side cap to prevent runaway loops
    aiSearchesPerMonth: 20,
    findMore: true,
  },
};

// Which tier first unlocks each radius/count value — used by the frontend to
// label locked options ("50 km — Pro") instead of just hiding them.
function tierRequiredFor(value, allOptions, tierOrder = ['free', 'starter', 'pro']) {
  for (const t of tierOrder) {
    if (TIERS[t][allOptions === ALL_RADIUS_OPTIONS_KM ? 'radiusOptions' : 'countOptions'].includes(value)) return t;
  }
  return 'pro';
}

function getTier(name) {
  return TIERS[name] || TIERS.free;
}

// ── Safety limit: no customer costs more than their plan brings in ───────────
// Every search costs us search credits. Someone who uses up everything, every month, in the
// most expensive style could cost more than they pay. Searches are never taken away: they
// only get cheaper as the month's cost (subscriptions.period_cost) goes up.
//   below 45% of the price   the style the customer chose
//   below 70%                Efficient
//   from there               quick checks only: the map, and what is free or remembered.
//                            (An AI search still looks every business up, the AI needs something to read.)
// What is left pays for PayPal's fee and the server.
function searchStyle({ price, spent, mode, ai }) {
  const share = price > 0 ? (spent || 0) / price : 0;
  if (share < 0.45) return { mode, saver: false };
  return { mode: 'efficient', saver: share >= 0.7 && !ai };
}

module.exports = { TIERS, getTier, searchStyle, ALL_RADIUS_OPTIONS_KM, ALL_COUNT_OPTIONS, tierRequiredFor };
