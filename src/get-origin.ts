const ORIGIN_REGEX = /^[a-z][a-z\d+.-]*:\/\/[^/?#]*/i;

export function getOrigin(url?: string | null): string | undefined {
  return url?.match(ORIGIN_REGEX)?.[0].toLowerCase();
}
