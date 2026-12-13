/** Grant keys that belong to the signed-in user's catalog roles. */
export function assignedGrantKeys(
  grants: Record<string, Record<string, boolean> | undefined>,
  roleIds: string[],
): string[] {
  return roleIds.flatMap((roleId) => {
    const rows = grants[roleId];
    return rows && typeof rows === 'object' ? Object.keys(rows) : [];
  });
}
