# An empty CI secret is not an absent one

**Symptom.** A step with a sensible default kept failing as if it had no configuration at all.

**Cause.** In GitHub Actions, `${{ secrets.X }}` for a secret that doesn't exist is an **empty
string**, not undefined. The script did `os.environ.get("X", default)`: the variable existed, so the
default never applied, and an empty path was used.

**Fix.**

```python
def env(name, default=None):
    value = os.environ.get(name, "").strip()
    return value or default
```

Empty and absent are treated the same, everywhere, through one helper.

**Related trap, same project.** A file-name pattern written as a regex was matched with `fnmatch`
(glob). It didn't error: it just reported "no file matches" — with the file visible in the folder
listing printed by that same error message. Name the matching dialect next to every pattern.
