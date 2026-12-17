"""Run in a MySQL session with isolated temporary tables, never application tables."""

import os
from contextlib import closing

import mysql.connector


def exercise(connection, compact):
    with closing(connection.cursor()) as cur:
        cur.execute("CREATE TEMPORARY TABLE probe_crawl_runs (crawl_run_id INT, status TEXT, completed_at DATETIME)")
        cur.execute("CREATE TEMPORARY TABLE probe_pipeline_submissions (submission_id INT, state TEXT, payload JSON, updated_at DATETIME)")
        cur.execute("CREATE TEMPORARY TABLE probe_pipeline_jobs (submission_id INT, status TEXT)")
        cur.execute("CREATE TEMPORARY TABLE probe_crawl_items (crawl_item_id INT PRIMARY KEY, crawl_run_id INT, submission_id INT, produced_at DATETIME, item_payload JSON, normalization_payload JSON)")
        cur.execute("SET @old = UTC_TIMESTAMP() - INTERVAL 100 DAY")
        cur.execute("INSERT INTO probe_crawl_runs VALUES (1, 'COMPLETED', @old), (2, 'FAILED', @old)")
        cur.execute("""INSERT INTO probe_pipeline_submissions VALUES
            (1, 'PUBLISHED', '{"article":{"content":"keep"}}', @old),
            (2, 'DUPLICATE_REVIEW_PENDING', '{"article":{}}', @old),
            (3, 'QUALITY_REJECTED', '{"article":{}}', @old)""")
        cur.execute("INSERT INTO probe_pipeline_jobs VALUES (3,'RETRY')")
        cur.execute("""INSERT INTO probe_crawl_items VALUES
            (1, 1, 1, @old, '{"rawArticle":{},"crawl":{"status":"SUCCESS"}}', '{"article":{}}'),
            (2, 1, 2, @old, '{"rawArticle":{}}', NULL),
            (3, 1, 3, @old, '{"rawArticle":{}}', NULL),
            (4, 1, 1, UTC_TIMESTAMP(), '{"rawArticle":{}}', NULL),
            (5, 2, 1, @old, '{"rawArticle":{}}', NULL)""")
        connection.commit()
        assert compact(connection) == 1
        assert compact(connection, apply=True) == 1
        assert compact(connection, apply=True) == 0
        cur.execute("SELECT COUNT(*) FROM probe_crawl_items WHERE JSON_CONTAINS_PATH(item_payload,'one','$.rawArticle')")
        assert cur.fetchone()[0] == 4
        cur.execute("SELECT item_payload->>'$.crawl.status', JSON_LENGTH(normalization_payload) FROM probe_crawl_items WHERE crawl_item_id=1")
        assert cur.fetchone() == ("SUCCESS", 0)
        cur.execute("SELECT payload->>'$.article.content' FROM probe_pipeline_submissions WHERE submission_id=1")
        assert cur.fetchone()[0] == "keep"


def run_probe():
    from tech_article_pipeline.persistence import retention

    # Only the disposable table names are substituted, including inside NOT EXISTS.
    try:
        tables, eligible = retention._TABLES, retention._ELIGIBLE
        for name in ("crawl_runs", "pipeline_submissions", "crawl_items"):
            retention._TABLES = retention._TABLES.replace(name, "probe_" + name)
        retention._ELIGIBLE = eligible.replace("pipeline_jobs", "probe_pipeline_jobs")
        with closing(mysql.connector.connect(
            host=os.environ["TECH_ARTICLE_MYSQL_HOST"],
            port=int(os.environ.get("TECH_ARTICLE_MYSQL_PORT", "3306")),
            user=os.environ["TECH_ARTICLE_MYSQL_USER"],
            password=os.environ["TECH_ARTICLE_MYSQL_PASSWORD"],
            database=os.environ["TECH_ARTICLE_MYSQL_DATABASE"],
        )) as connection:
            exercise(connection, retention.compact)
    finally:
        retention._TABLES, retention._ELIGIBLE = tables, eligible


def test_compaction():
    if os.getenv("PIPELINE_TEST_MYSQL") != "1":
        import pytest

        pytest.skip("MySQL session not configured")
    run_probe()


if __name__ == "__main__":
    run_probe()
    print("PASS: preview, retention, retries, review, age and article preservation")
