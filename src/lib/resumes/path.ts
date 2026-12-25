// Match the private bucket's flat owner folder and 0012's path checks.
export function isOwnedPdfPath(owner: string, path: unknown): path is string {
  return typeof path === "string" && path.startsWith(owner + "/") &&
    /^[^/]+\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.pdf$/.test(path);
}
