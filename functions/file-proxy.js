// Lets an authenticated user download a document from cloud storage without the
// function ever touching the bytes: it asks the storage API for a short-lived
// pre-signed URL and answers 302. No payload limits, no egress through the
// function, and the original file name comes from the storage service itself.

const ID_PATTERN = /^[A-Za-z0-9!_-]{10,120}$/;

export async function handleFile(req, { getDownloadUrl }) {
  const id = req.query?.id;
  if (!id || !ID_PATTERN.test(id)) return text(400, "invalid id");

  let location;
  try {
    location = await getDownloadUrl(id);
  } catch {
    return text(502, "storage unavailable");
  }
  if (!location) return text(404, "not found");

  return {
    status: 302,
    // The URL expires within the hour: never cache the redirect.
    headers: { Location: location, "Cache-Control": "no-store" },
    body: "",
  };
}

// Microsoft Graph implementation of getDownloadUrl.
// Gotcha: do NOT add $select to this request. The pre-signed URL is an instance
// annotation (@microsoft.graph.downloadUrl), and any $select filters it out,
// so the call "works" and returns no URL.
export function graphDownloadUrl({ fetchImpl = fetch, getToken, driveId }) {
  return async (itemId) => {
    const res = await fetchImpl(
      `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(itemId)}`,
      { headers: { Authorization: `Bearer ${await getToken()}` } },
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`graph status ${res.status}`);
    return (await res.json())["@microsoft.graph.downloadUrl"] ?? null;
  };
}

function text(status, message) {
  return { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: message };
}
