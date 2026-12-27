// Check membership as well as effective privileges. NOINHERIT alone does
// not prevent a session from switching into a privileged role.
export const unsafeRole = `EXISTS (
  SELECT FROM pg_roles
  WHERE pg_has_role(current_user,oid,'MEMBER')
    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolname='cisokit_owner')
)`;

const roleQuery = `SELECT ${unsafeRole} AS unsafe`;

export async function requireRestrictedRole(client) {
  const {rows:[role]} = await client.query(roleQuery);
  if (role?.unsafe !== false) throw Error("Unsafe database role");
}
