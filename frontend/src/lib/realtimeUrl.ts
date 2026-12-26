export function createWebSocketUrl(baseUrl: string, matchId: string, since: number): string {
  const url = new URL(baseUrl);
  if (url.protocol === 'https:') url.protocol = 'wss:';
  else if (url.protocol === 'http:') url.protocol = 'ws:';
  url.pathname = '/ws';
  url.search = '';
  url.searchParams.set('matchId', matchId);
  url.searchParams.set('since', String(since));
  return url.toString();
}
