// Helpers for platform admins, service calls and store actors.
function isPlatformAdmin(auth) {
  return Boolean(
    auth && (auth.isService || (auth.actorType === 'user' && auth.role === 'platform_admin'))
  );
}

function actorTypeFor(auth) {
  if (!auth) return null;
  if (auth.isService) return 'system';
  if (auth.role === 'platform_admin') return 'platform_admin';
  if (auth.actorType === 'user') return 'user';
  if (auth.actorType === 'customer') return 'customer';
  if (auth.actorType === 'rider') return 'rider';
  return null;
}

module.exports = { isPlatformAdmin, actorTypeFor };
