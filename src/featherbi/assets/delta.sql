-- The client passes the numbered NDJSON documents in order, not parsed actions.
WITH actions AS (
    /*checkpoint*/
    SELECT version, line::JSON AS action
    FROM unnest(?::JSON::VARCHAR[]) WITH ORDINALITY AS commits(body, version),
         unnest(string_split(body, chr(10))) AS lines(line)
    WHERE trim(line) != ''
), features AS (
    SELECT unnest((action->'$.protocol.readerFeatures')::VARCHAR[]) AS feature FROM actions
    UNION ALL
    SELECT CASE
        WHEN action->>'$.add.deletionVector' IS NOT NULL OR action->>'$.metaData.configuration."delta.enableDeletionVectors"' = 'true'
            THEN 'deletionVectors'
        WHEN action->>'$.protocol.minReaderVersion' = '2' OR action->>'$.metaData.configuration."delta.columnMapping.mode"' IN ('name','id')
            THEN 'columnMapping'
        WHEN (action->>'$.protocol.minReaderVersion')::INT NOT IN (1, 3)
            THEN 'minReaderVersion ' || (action->>'$.protocol.minReaderVersion')
    END FROM actions
), files AS (
    SELECT version, action->>'$.add.path' AS added, action->>'$.remove.path' AS removed FROM actions
), active AS (
    SELECT coalesce(added, removed) AS path FROM files
    WHERE added IS NOT NULL OR removed IS NOT NULL
    GROUP BY path HAVING arg_max(added IS NOT NULL, version)
)
SELECT DISTINCT feature, NULL AS path FROM features WHERE feature IS NOT NULL
UNION ALL
SELECT NULL, CASE
    WHEN regexp_matches(url_decode(path), '(^/|(^|/)\.\.?(/|$)|\\|^[a-zA-Z]+:)') OR regexp_matches(path, '[?#*]') THEN error('Invalid Delta path')
    ELSE path END
FROM active
