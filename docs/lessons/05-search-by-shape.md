# Search payloads by shape, not by field name

**Symptom.** The first extraction linked a few hundred photos. The real number was 85× larger.

**Cause.** The extractor looked for photos under the field names in the API documentation. In
production, photos were nested several levels deep inside per-template checklist tables, with
field names that differ per inspection type (and some fields were spelled differently from the docs).

**Fix.** Walk the payload recursively and recognise a photo by its **shape**: an object with a
string `url`. Field names became irrelevant.

```python
def find_photos(node, path=""):
    if isinstance(node, dict):
        if isinstance(node.get("url"), str):
            yield path, node
        for k, v in node.items():
            yield from find_photos(v, f"{path}.{k}" if path else k)
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from find_photos(v, f"{path}[{i}]")
```

**Generalisation.** The same mistake was paid three times on this project: photos, references to
master entities (recognised by carrying a type code alongside the code) and option lists. When
a schema is user-configurable, the stable thing is the shape, not the name.

**Corollary.** Anything the extractor doesn't classify is **reported with a count**, never silently
dropped.
