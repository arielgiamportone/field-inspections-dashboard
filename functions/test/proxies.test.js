import { test } from "node:test";
import assert from "node:assert/strict";

import { checkTarget, handlePhoto } from "../photo-proxy.js";
import { graphDownloadUrl, handleFile } from "../file-proxy.js";

const HOSTS = ["files.inspections.example"];
const OK_URL = "https://files.inspections.example/photos/123.jpg";

const image = () => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { "content-type": "image/jpeg" } });
const redirect = (to) => new Response(null, { status: 302, headers: { location: to } });

function fakeFetch(...responses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  fn.calls = calls;
  return fn;
}

const photo = (u, fetchImpl) => handlePhoto({ query: { u } }, { fetchImpl, token: "secret", allowedHosts: HOSTS });

// --- SSRF guard -------------------------------------------------------------

for (const [label, url] of [
  ["other host", "https://evil.example/x.jpg"],
  ["allowed host as subdomain of another", "https://files.inspections.example.evil.example/x.jpg"],
  ["allowed host in userinfo", "https://files.inspections.example@evil.example/x.jpg"],
  ["plain http", "http://files.inspections.example/x.jpg"],
  ["internal address", "https://169.254.169.254/latest/meta-data"],
  ["non-default port", "https://files.inspections.example:8443/x.jpg"],
  ["not a url", "javascript:alert(1)"],
]) {
  test(`rejects ${label}`, async () => {
    const fetchImpl = fakeFetch();
    const res = await photo(url, fetchImpl);
    assert.equal(res.status, 400);
    assert.equal(fetchImpl.calls.length, 0, "must not reach the network");
  });
}

test("host match is case-insensitive", () => {
  assert.equal(checkTarget("https://FILES.Inspections.example/a.jpg", HOSTS).ok, true);
});

// --- Happy path and token handling ------------------------------------------

test("serves the image with a private cache header", async () => {
  const fetchImpl = fakeFetch(image());
  const res = await photo(OK_URL, fetchImpl);
  assert.equal(res.status, 200);
  assert.equal(res.headers["Content-Type"], "image/jpeg");
  assert.match(res.headers["Cache-Control"], /^private/);
  assert.equal(fetchImpl.calls[0].init.headers.Authorization, "Bearer secret");
});

test("never echoes the token in error responses", async () => {
  const res = await photo(OK_URL, fakeFetch(new Response("denied", { status: 401 })));
  assert.equal(res.status, 502);
  assert.doesNotMatch(String(res.body), /secret/);
});

// --- Redirects ----------------------------------------------------------------

test("follows a redirect that stays on an allowed host", async () => {
  const fetchImpl = fakeFetch(redirect("/photos/123-v2.jpg"), image());
  const res = await photo(OK_URL, fetchImpl);
  assert.equal(res.status, 200);
  assert.equal(fetchImpl.calls[1].url, "https://files.inspections.example/photos/123-v2.jpg");
});

test("refuses a redirect to a host outside the allow-list", async () => {
  const fetchImpl = fakeFetch(redirect("https://169.254.169.254/latest/meta-data"));
  const res = await photo(OK_URL, fetchImpl);
  assert.equal(res.status, 502);
  assert.equal(fetchImpl.calls.length, 1, "must not follow");
});

test("stops redirect loops", async () => {
  const loop = Array.from({ length: 10 }, () => redirect(OK_URL));
  const res = await photo(OK_URL, fakeFetch(...loop));
  assert.equal(res.status, 502);
});

// --- Upstream failures --------------------------------------------------------

test("an HTML login page is not passed off as an image", async () => {
  const login = new Response("<html>Sign in</html>", { status: 200, headers: { "content-type": "text/html" } });
  const res = await photo(OK_URL, fakeFetch(login));
  assert.equal(res.status, 502);
});

test("maps 404 and timeouts", async () => {
  assert.equal((await photo(OK_URL, fakeFetch(new Response("", { status: 404 })))).status, 404);
  const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
  assert.equal((await photo(OK_URL, fakeFetch(timeout))).status, 504);
});

// --- File proxy ---------------------------------------------------------------

test("file proxy answers 302 to the pre-signed url and is never cached", async () => {
  const res = await handleFile({ query: { id: "01ABCDEFGHIJK" } }, { getDownloadUrl: async () => "https://storage.example/signed?sig=x" });
  assert.equal(res.status, 302);
  assert.equal(res.headers.Location, "https://storage.example/signed?sig=x");
  assert.equal(res.headers["Cache-Control"], "no-store");
});

test("file proxy validates the id before calling storage", async () => {
  let called = false;
  const res = await handleFile({ query: { id: "../../etc/passwd" } }, { getDownloadUrl: async () => { called = true; } });
  assert.equal(res.status, 400);
  assert.equal(called, false);
});

test("file proxy maps missing items and storage errors", async () => {
  assert.equal((await handleFile({ query: { id: "01ABCDEFGHIJK" } }, { getDownloadUrl: async () => null })).status, 404);
  const boom = async () => { throw new Error("down"); };
  assert.equal((await handleFile({ query: { id: "01ABCDEFGHIJK" } }, { getDownloadUrl: boom })).status, 502);
});

test("graph adapter reads the annotation and does not use $select", async () => {
  const fetchImpl = fakeFetch(Response.json({ name: "report.pdf", "@microsoft.graph.downloadUrl": "https://signed.example/r" }));
  const get = graphDownloadUrl({ fetchImpl, getToken: async () => "t", driveId: "drive1" });
  assert.equal(await get("01ABCDEFGHIJK"), "https://signed.example/r");
  assert.doesNotMatch(fetchImpl.calls[0].url, /\$select/);
});
