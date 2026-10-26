# A temporal dead zone left the page dead with a green deploy

**Symptom.** After moving heavy data to a lazily-fetched JSON, the dashboard rendered but no tab or
button responded. The deploy was green.

**Cause.** The generated script called the loader **before** the `let` declarations of the data
variables. Touching a `let` before its declaration throws `ReferenceError` (temporal dead zone), and
the error stopped the script before it defined any handler. The static HTML still painted, so it
looked alive.

**Fix.** The loader uses its own flag declared with `var` (hoisted, no dead zone), and the preload is
deferred with `setTimeout(..., 0)` so it runs after the whole script has been evaluated. Every entry
point that needs the data goes through one gate that queues the action until the data arrives.

**The test that lied.** The first regression test *executed* the script with DOM stubs. It passed on
the broken build too: it died earlier on a missing DOM API and never reached the faulty line.
The test that works checks the **position** of the call relative to the declarations in the
generated HTML. It's dumb, fast, and it fails on exactly this bug.

**Lesson.** Generated JS is verified in a real browser, and a test that executes code is only as good
as how far it actually gets.
