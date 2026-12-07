from app.guard import validate_sql


def test_allows_read_only_aggregate():
    result = validate_sql(
        """
        SELECT c.name AS channel, ROUND(SUM(o.gmv), 2) AS gmv
        FROM orders AS o
        JOIN channels AS c ON c.id = o.channel_id
        WHERE o.status = 'paid'
          AND o.paid_at >= '2026-11-30'
          AND o.paid_at < '2026-12-07'
        GROUP BY c.name
        """
    )
    assert result.ok is True
    assert "limit" in result.normalized_sql.lower()
    assert result.sql_hash.startswith("sha256:")


def test_rejects_write_operation():
    result = validate_sql("DELETE FROM orders")
    assert result.ok is False
    assert result.error_code == "READ_ONLY_REQUIRED"


def test_rejects_multiple_statements():
    result = validate_sql("SELECT name FROM channels; SELECT name FROM channels")
    assert result.ok is False
    assert result.error_code == "MULTIPLE_STATEMENTS"


def test_rejects_unknown_table():
    result = validate_sql("SELECT name FROM sqlite_master")
    assert result.ok is False
    assert result.error_code == "TABLE_FORBIDDEN"

