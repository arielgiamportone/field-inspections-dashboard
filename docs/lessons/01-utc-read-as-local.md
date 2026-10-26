# The API returned UTC; the UI already converted it

**Symptom.** For years the operations team reported times that were "sometimes 1 or 2 hours off,
with no pattern". In the dashboard, about 1.7 % of records appeared on the previous day.

**Cause.** The SaaS UI shows local time; its API returns UTC. The pipeline parsed timestamps with
`pd.to_datetime(..., utc=True).dt.tz_convert(None)`, which **drops the zone without converting**.
A check finished at 07:28 local showed as 05:28.

**The pattern that gave it away.** "No pattern" was wrong: **+1 h in winter, +2 h in summer** is the
exact signature of UTC read as local time in a CET/CEST zone. Comparing one record's export
(`17:58:30`) with its API value (`15:58:30Z`) confirmed it.

**Fix.**

```python
def to_local(series, tz="Europe/Madrid"):
    return (pd.to_datetime(series, utc=True)
              .dt.tz_convert(tz)
              .dt.tz_localize(None))
```

One function, applied **at load time** to every timestamp column, so no view can forget it.

**How it stays fixed.** A 23-case test covering DST boundaries, midnight crossings and month ends.
None of the shifted records crossed a month boundary — that was luck, not design, and the test is
what turns it into design.
