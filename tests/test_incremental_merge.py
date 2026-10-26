import sys
import unittest
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from incremental_merge import (  # noqa: E402
    SuspiciousDeletion,
    cascade_delete,
    merge_with_authority_window,
)

WINDOW = (pd.Timestamp("2026-07-01"), pd.Timestamp("2026-09-30"))


def history(n_old=50, n_window=40):
    """Synthetic inspections: n_old before the window, n_window inside it."""
    old = pd.DataFrame({
        "inspection_id": range(1, n_old + 1),
        "date": pd.date_range("2025-01-01", periods=n_old, freq="5D"),
        "score": 80,
    })
    recent = pd.DataFrame({
        "inspection_id": range(1000, 1000 + n_window),
        "date": pd.date_range("2026-07-02", periods=n_window, freq="2D"),
        "score": 80,
    })
    return pd.concat([old, recent], ignore_index=True)


def window_rows(hist):
    return hist[hist["date"] >= WINDOW[0]].copy()


def merge(hist, fresh, **kw):
    return merge_with_authority_window(
        hist, fresh, key="inspection_id", date_col="date",
        window_start=WINDOW[0], window_end=WINDOW[1], **kw)


class TestAuthorityWindow(unittest.TestCase):

    def test_unchanged_response_is_a_no_op(self):
        h = history()
        r = merge(h, window_rows(h))
        self.assertEqual(len(r.table), len(h))
        self.assertEqual(r.inserted, 0)
        self.assertEqual(r.deleted_keys, set())

    def test_upsert_updates_and_inserts(self):
        h = history()
        fresh = window_rows(h)
        fresh.loc[fresh.index[0], "score"] = 55
        new = pd.DataFrame({"inspection_id": [5000], "date": [pd.Timestamp("2026-09-15")],
                            "score": [90]})
        r = merge(h, pd.concat([fresh, new], ignore_index=True))
        self.assertEqual(r.inserted, 1)
        self.assertEqual(r.updated, 40)
        self.assertEqual(r.table.set_index("inspection_id").loc[1000, "score"], 55)

    def test_row_deleted_at_source_inside_window_is_removed(self):
        h = history()
        fresh = window_rows(h)
        fresh = fresh[fresh["inspection_id"] != 1005]
        r = merge(h, fresh)
        self.assertEqual(r.deleted_keys, {1005})
        self.assertNotIn(1005, set(r.table["inspection_id"]))

    def test_rows_outside_window_are_never_touched(self):
        h = history()
        r = merge(h, window_rows(h))
        old_ids = set(range(1, 51))
        self.assertTrue(old_ids <= set(r.table["inspection_id"]))

    def test_partial_response_aborts(self):
        h = history()
        fresh = window_rows(h).head(20)  # half the window missing
        with self.assertRaises(SuspiciousDeletion):
            merge(h, fresh)

    def test_empty_response_aborts(self):
        h = history()
        with self.assertRaises(SuspiciousDeletion):
            merge(h, window_rows(h).head(0))

    def test_threshold_is_configurable(self):
        h = history()
        fresh = window_rows(h).head(30)  # 25 % missing
        r = merge(h, fresh, max_delete_ratio=0.30)
        self.assertEqual(len(r.deleted_keys), 10)

    def test_duplicate_keys_in_response_are_rejected(self):
        h = history()
        fresh = window_rows(h)
        with self.assertRaises(ValueError):
            merge(h, pd.concat([fresh, fresh.head(1)], ignore_index=True))


class TestCascade(unittest.TestCase):

    def test_children_of_deleted_parents_go_preexisting_orphans_stay(self):
        photos = pd.DataFrame({
            "inspection_id": [1005, 1005, 1006, 9999],  # 9999: pre-existing orphan
            "url": ["a", "b", "c", "d"],
        })
        out = cascade_delete(photos, "inspection_id", {1005})
        self.assertEqual(list(out["url"]), ["c", "d"])


if __name__ == "__main__":
    unittest.main()
