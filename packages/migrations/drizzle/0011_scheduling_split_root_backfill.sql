-- schedule-effort-allocations D-20, AC-23 (T30): lineage of split parts made before split_root
-- existed. Each part's `created` history entry names the allocation it was cut from (split_of),
-- which may itself be a part; follow split_of to the first allocation that was not split off and
-- store it as the part's split_root. Allocations themselves are not changed otherwise: the next
-- save in the person's chain joins neighbouring parts (owner ruling 2026-12-09).
-- Re-runnable: only rows without a split_root are written. The depth bound guards against a cycle
-- that should not exist.
WITH RECURSIVE parent AS (
  SELECT DISTINCT ON (allocation_id) allocation_id AS id, split_of AS parent_id
  FROM scheduling.allocation_history
  WHERE split_of IS NOT NULL
  ORDER BY allocation_id, created_at, id
), walk (id, root_id, depth) AS (
  SELECT id, parent_id, 1 FROM parent
  UNION ALL
  SELECT w.id, p.parent_id, w.depth + 1
  FROM walk w
  JOIN parent p ON p.id = w.root_id
  WHERE w.depth < 1000
), root AS (
  SELECT DISTINCT ON (id) id, root_id
  FROM walk
  ORDER BY id, depth DESC
)
UPDATE scheduling.allocations AS a
SET split_root = root.root_id
FROM root
WHERE a.id = root.id
  AND a.split_root IS NULL
  AND a.estimate_minutes IS NOT NULL;
