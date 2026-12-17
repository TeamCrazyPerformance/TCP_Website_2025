"""Compact redundant copies only. Keep submissions for retries, articles and audit metadata."""

import argparse
from contextlib import closing

import mysql.connector

from tech_article_pipeline.settings import Settings

# The worker reads the original submission, not the crawl cache. Leave review cases,
# failed runs and unfinished jobs alone. Recheck these guards when updating a batch.
_TABLES = """
crawl_items AS i
JOIN crawl_runs AS r ON r.crawl_run_id = i.crawl_run_id
JOIN pipeline_submissions AS s ON s.submission_id = i.submission_id
"""
_ELIGIBLE = """
r.status = 'COMPLETED' AND r.completed_at < UTC_TIMESTAMP() - INTERVAL 90 DAY
AND i.produced_at < UTC_TIMESTAMP() - INTERVAL 90 DAY
AND s.updated_at < UTC_TIMESTAMP() - INTERVAL 90 DAY
AND s.state IN ('PUBLISHED', 'DUPLICATE', 'QUALITY_REJECTED')
AND JSON_CONTAINS_PATH(s.payload, 'one', '$.article')
AND (JSON_CONTAINS_PATH(i.item_payload, 'one', '$.rawArticle')
     OR JSON_CONTAINS_PATH(i.normalization_payload, 'one', '$.article'))
AND NOT EXISTS (
    SELECT 1 FROM pipeline_jobs AS j WHERE j.submission_id = s.submission_id
    AND j.status IN ('PENDING', 'RUNNING', 'RETRY')
)
"""


def compact(connection, *, apply: bool = False) -> int:
    with closing(connection.cursor()) as cursor:
        if not apply:
            cursor.execute(f"SELECT COUNT(*) FROM {_TABLES} WHERE {_ELIGIBLE}")
            return int(cursor.fetchone()[0])

        changed = 0
        # Cap the work per invocation, keep transactions small on a busy server.
        for _ in range(20):
            try:
                cursor.execute(
                    f"SELECT i.crawl_item_id FROM {_TABLES} WHERE {_ELIGIBLE} "
                    "ORDER BY i.crawl_item_id LIMIT 100"
                )
                ids = [row[0] for row in cursor.fetchall()]
                if not ids:
                    connection.rollback()
                    break
                placeholders = ",".join(["%s"] * len(ids))
                cursor.execute(
                    f"UPDATE {_TABLES} SET "
                    "i.item_payload = JSON_REMOVE(i.item_payload, '$.rawArticle'), "
                    "i.normalization_payload = JSON_REMOVE(i.normalization_payload, '$.article') "
                    f"WHERE i.crawl_item_id IN ({placeholders}) AND {_ELIGIBLE}",
                    tuple(ids),
                )
                updated = cursor.rowcount
                connection.commit()
                changed += updated
                if not updated:
                    break
            except Exception:
                connection.rollback()
                raise
        return changed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    cfg = Settings.from_env()
    if cfg.backend != "mysql":
        parser.error("MySQL backend required")
    with closing(mysql.connector.connect(
        host=cfg.mysql_host, port=cfg.mysql_port, user=cfg.mysql_user,
        password=cfg.mysql_password, database=cfg.mysql_database, autocommit=False,
    )) as connection:
        count = compact(connection, apply=args.apply)
        print("Compacted rows:" if args.apply else "Eligible rows:", count)


if __name__ == "__main__":
    main()
