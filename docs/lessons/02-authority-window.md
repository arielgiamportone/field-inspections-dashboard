# Propagating deletions without trusting a partial response

**Symptom.** Test records deleted at the source kept showing up and counting in "this month".

**Cause.** The incremental refresh was a pure upsert over a cached history: rows that stopped coming
back were never removed.

**The naive fix is dangerous.** "Delete whatever didn't come back" wipes the whole history, because
the refresh only asks for the last three months. And a transient API failure returning fewer rows
would delete real data.

**Fix: an authority window.** A missing row is treated differently depending on where it falls:

| Row missing from the response… | Action |
|---|---|
| …and its date is **inside** the queried window | the source no longer has it → delete |
| …and it is **outside** the window | we never asked → keep |

Child tables (photos, checklist items) are cleaned in cascade by the parent key.

**Safety net.** If a run would delete more than 10 % of the window, it **aborts and fails the job**
instead. A real deletion is 1–2 rows out of ~900; a large drop means the response is incomplete.
Tested with the three failure modes, including the API returning zero rows.

**What it does not solve.** Dimension tables: an entity absent from the window wasn't deleted,
it just wasn't visited. That needs a different criterion (no fact row references it).

Clean-room implementation: [`src/incremental_merge.py`](../../src/incremental_merge.py).
