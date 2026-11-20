/**
 * Whether the app opens a Chrome DevTools Protocol port, and which.
 *
 * The port gives any program on the machine full control of the window and everything it shows, so a
 * Yoraito build (which shows finance data) opens one only when it is asked for by name: a test harness
 * or a developer sets OPENWORK_ELECTRON_REMOTE_DEBUG_PORT. Other builds keep probing for a free port.
 *
 * Returns { mode: "explicit", port } | { mode: "probe" } | { mode: "off" }.
 */
export function debugPortPolicy({ flavor, explicit }) {
  const requested = Number.parseInt(String(explicit ?? "").trim(), 10);
  if (Number.isFinite(requested) && requested > 0) return { mode: "explicit", port: requested };
  if (flavor === "yoraito") return { mode: "off" };
  return { mode: "probe" };
}
