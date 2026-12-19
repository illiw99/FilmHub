export function normalizeApiUrl(apiUrl: string, pageHostname: string, pageOrigin: string) {
  // Local cookie sessions require the website and API to use the same host.
  if (["localhost", "127.0.0.1"].includes(pageHostname)) {
    const address = new URL(apiUrl, pageOrigin);
    if (["localhost", "127.0.0.1"].includes(address.hostname)) {
      address.hostname = pageHostname;
      return address.href.replace(/\/$/, "");
    }
  }
  return apiUrl;
}
