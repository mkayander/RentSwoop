// Use identical gates on the isolated D1 target and the offline restore.
export const integrity = {
  schema:
    "SELECT CASE WHEN COUNT(*)=1 THEN MAX(version) END AS version FROM catalog_versions",
  drift: `WITH current AS (
 SELECT workspace,page,version,payload,home FROM catalog_listings WHERE workspace=?
 UNION ALL SELECT workspace,page,version,payload,NULL FROM catalog_reviews WHERE workspace=?)
 SELECT EXISTS(SELECT 1 FROM current r LEFT JOIN catalog_events e
 ON e.workspace=r.workspace AND e.page=r.page AND e.version=r.version
 WHERE e.seq IS NULL OR e.snapshot<>r.payload OR (r.home IS NOT NULL AND e.home<>r.home)
 OR r.version<>(SELECT count(*) FROM catalog_events h WHERE h.workspace=r.workspace AND h.page=r.page))
 OR EXISTS(SELECT 1 FROM catalog_events e LEFT JOIN current r
 ON r.workspace=e.workspace AND r.page=e.page
 WHERE e.workspace=? AND (r.page IS NULL OR e.version<1 OR r.version<e.version)) AS drift`,
  active:
    "SELECT COUNT(*) AS n FROM catalog_reviews WHERE workspace=? AND state IN ('Working','Queued')",
  pending: `SELECT (SELECT COUNT(*) FROM verification_requests WHERE terminal IS NULL)
        + (SELECT COUNT(*) FROM votes WHERE done<>1 OR done IS NULL)
        + (SELECT COUNT(*) FROM verification_batches b WHERE b.completed IS NULL AND EXISTS (
             SELECT 1 FROM verification_requests r WHERE r.batch=b.batch)) AS n`,
} as const;
