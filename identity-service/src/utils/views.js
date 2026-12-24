// Response shapes shared by services and controllers.

function storeSummary(store) {
  if (!store) return null;
  return {
    id: store.id,
    name: store.name,
    slug: store.slug,
    logo_url: store.logo_url || null,
    currency: store.currency,
    timezone: store.timezone,
    status: store.status,
  };
}

// Removes password_hash from a database row.
function actorView(actor) {
  if (!actor) return null;
  const { password_hash, ...safe } = actor;
  return safe;
}

module.exports = { storeSummary, actorView };
