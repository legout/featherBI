-- The client passes the numbered NDJSON documents in order, not parsed actions.
WITH RECURSIVE actions AS (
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
-- Follow the latest schema even if a column has never been written or all files were removed.
-- Address vectors preserve field order while spelling nested types. Never interpolate a raw type.
), nodes(addr, name, dtype, kind) AS (
    SELECT []::INT[], NULL::VARCHAR, arg_max(action->>'$.metaData.schemaString', version)::JSON, 'struct'
    FROM actions HAVING NOT EXISTS (SELECT 1 FROM features WHERE feature IS NOT NULL)
    UNION ALL
    SELECT list_append(addr, child.key::INT), child.value->>'name', child.value->'type',
           coalesce(child.value->>'$.type.type', child.value->>'type')
    FROM nodes, json_each(CASE kind
        WHEN 'struct' THEN dtype->'fields'
        WHEN 'array' THEN json_array(json_object('type', dtype->'elementType'))
        WHEN 'map' THEN json_array(json_object('type', dtype->'keyType'), json_object('type', dtype->'valueType'))
    END) child
), tokens AS (
    SELECT addr,
        IF(len(addr) > 1 AND addr[-1] > 0, ', ', '') ||
        IF(len(addr) > 1 AND name IS NOT NULL, '"' || replace(name, '"', '""') || '" ', '') ||
        CASE
            WHEN kind = 'struct' THEN 'STRUCT(' WHEN kind = 'map' THEN 'MAP(' WHEN kind = 'array' THEN ''
            WHEN kind = 'string' THEN 'VARCHAR' WHEN kind = 'binary' THEN 'BLOB'
            WHEN kind = 'byte' THEN 'TINYINT' WHEN kind = 'short' THEN 'SMALLINT' WHEN kind = 'long' THEN 'BIGINT'
            WHEN kind = 'timestamp' THEN 'TIMESTAMPTZ' WHEN kind = 'timestamp_ntz' THEN 'TIMESTAMP'
            WHEN kind IN ('boolean','integer','float','double','date') OR regexp_full_match(kind, 'decimal\([0-9]+,[0-9]+\)') THEN kind
            ELSE error('Invalid Delta type')
        END AS token
    FROM nodes WHERE len(addr) > 0
    UNION ALL
    SELECT list_append(addr, 2147483647), IF(kind = 'array', '[]', ')')
    FROM nodes WHERE len(addr) > 0 AND kind IN ('struct','map','array')
), columns AS (
    SELECT addr[1] AS pos, string_agg(token, '' ORDER BY addr) AS sql_type FROM tokens GROUP BY pos
)
SELECT DISTINCT feature, NULL AS path, NULL AS col, NULL AS sql_type, NULL AS pos FROM features WHERE feature IS NOT NULL
UNION ALL
SELECT NULL, NULL, name, sql_type, pos FROM columns JOIN nodes ON addr = [pos]
UNION ALL
SELECT NULL, CASE
    WHEN regexp_matches(url_decode(path), '(^/|(^|/)\.\.?(/|$)|\\|^[a-zA-Z]+:)') OR regexp_matches(path, '[?#*]') THEN error('Invalid Delta path')
    ELSE path END, NULL, NULL, NULL
FROM active
ORDER BY pos
