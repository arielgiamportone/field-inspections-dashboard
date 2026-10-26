# Broken images were an expired session, not a broken token

**Symptom.** One morning every photo in the dashboard showed as broken. The obvious suspect was the
service token the photo proxy uses against the third-party API.

**Cause.** The token was fine (it has no expiry). The **user's** session on the dashboard had expired.
The browser kept serving the cached HTML, so the page looked normal, but every request to the proxy
was redirected to the login page. Each `<img>` received HTML and fired its `onerror`.

**How it was found.** Checking the identity endpoint (`/.auth/me`) returned no principal. That one
request separates "the proxy is broken" from "nobody is logged in".

**Fixes, at both ends.**

- **Client:** the page checks the session on load and every 5 minutes (it can also expire with the
  page open) and shows a banner with a sign-in button that returns to the same view.
- **Proxy:** it refuses to pass through anything that isn't `image/*`. An upstream login page now
  comes back as an explicit `502 upstream did not return an image` instead of a silent broken
  thumbnail. See [`functions/photo-proxy.js`](../../functions/photo-proxy.js).

**Lesson.** When everything breaks at once, check the cheapest shared dependency first: here, the
session, not the credential. And make each layer say *why* it failed, because a broken image says
nothing.
