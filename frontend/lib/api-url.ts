export function normalizeApiUrl(apiUrl: string, pageHostname: string, pageOrigin: string) {
  if (typeof apiUrl !== "string" || !/^(?:https?:\/\/|\/)/i.test(apiUrl)) {
    throw new Error("Invalid API address.");
  }
  const address = new URL(apiUrl, pageOrigin);
  if (address.username || address.password || address.search || address.hash) {
    throw new Error("Invalid API address.");
  }
  // Local cookie sessions require the website and API to use the same host.
  const localHosts = ["localhost", "127.0.0.1"];
  if (localHosts.includes(pageHostname) && localHosts.includes(address.hostname)) {
    address.hostname = pageHostname;
  }
  return address.href.replace(/\/$/, "");
}
