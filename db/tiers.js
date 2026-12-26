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
    costSteps: { thorough: 3.5, efficient: 3.8, quick: 4, ai: 4.2, most: 4.45 },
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
    costSteps: { thorough: 5, efficient: 6.8, quick: 7.6, ai: 9.2, most: 9.9 },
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

// ── Safety limit: what a customer can cost us in a month, at most ────────────
// Every search costs us search credits. `costSteps` of a plan are US dollars, compared with
// what this month's searches have cost so far (subscriptions.period_cost). Searches are
// never taken away, they only get cheaper:
//   below `thorough`   the style the customer chose
//   below `efficient`  Efficient
//   below `quick`      quick checks: the map, and what is free or remembered
//   from there on      one map view per search (3 credits), the rest is free or remembered
// An AI search looks businesses up until `ai`, because the AI needs something to read. The
// rest up to `most` is room for the AI itself and for those single map views. At `most`
// not even they are paid for any more.
// `stop` and `most` go along with the search and are checked before every single paid
// request, so a long search, or two at the same time, cannot run past them.
function searchStyle({ tier, spent, mode, ai }) {
  const c = tier && tier.costSteps, s = spent || 0;
  if (!c) return { mode, saver: false, stop: Infinity, most: Infinity };
  const limits = { stop: ai ? c.ai : c.quick, most: c.most };
  if (s < c.thorough) return { mode, saver: false, ...limits };
  return { mode: 'efficient', saver: s >= (ai ? c.ai : c.efficient), ...limits };
}

module.exports = { TIERS, getTier, searchStyle, ALL_RADIUS_OPTIONS_KM, ALL_COUNT_OPTIONS, tierRequiredFor };
