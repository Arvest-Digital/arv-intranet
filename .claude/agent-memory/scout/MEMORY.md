# Scout memory

- [Access roles + permission check](access-and-permissions.md) — identity owns roles/access list; `requirePermission` in @arv/kernel (packages/kernel/src/permission.ts); actor resolved per request
- Identity tables: `modules/identity/src/infrastructure/schema.ts` uses `identity.table(...)` (pgSchema 'identity'), re-verified 2026-12-24.
- Permission keys: `modules/<m>/src/permissions.ts`, exported from module root; the kernel holds only the `Permission` type and `requirePermission`.
