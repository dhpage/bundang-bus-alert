import { createServerClient } from '../../netlify/functions/_lib/supabaseClient.js';

export function mockPersistence() {
  const tables = new Map([
    ['feedback_rooms', ['client_id', new Map()]],
    ['notice_boards', ['id', new Map()]],
    ['gbis_route_shapes', ['route_id', new Map()]],
  ]);
  const requests = [];
  let conflicts = 0;
  function fetchImpl(input, options) {
    const { headers, method, body } = options;
    const url = new URL(input);
    requests.push({ url, headers, method, body });
    const [key, rows] = tables.get(url.pathname.split('/').at(-1));
    const filters = [...url.searchParams].filter(([column]) => !['order', 'limit', 'select', 'on_conflict'].includes(column));
    const select = () => [...rows.values()].filter(row => filters.every(([column, rule]) => {
      const [operator, value] = [rule.slice(0, 2), rule.slice(3)];
      return operator === 'eq' ? row[column] === value : row[column] > value;
    }));
    let result;
    if (method === 'POST') {
      const row = JSON.parse(body);
      if (rows.has(row[key]) && headers.get('prefer')?.includes('ignore-duplicates')) {
        conflicts++;
        result = [];
      } else {
        rows.set(row[key], row);
        result = [row];
      }
    } else if (method === 'PATCH') {
      result = select().map(row => {
        const updated = { ...row, ...JSON.parse(body) };
        rows.set(row[key], updated);
        return updated;
      });
      if (!result.length) conflicts++;
    } else {
      const limit = Number(url.searchParams.get('limit')) || Infinity;
      result = select().sort((a, b) => a[key].localeCompare(b[key])).slice(0, limit);
    }
    return Promise.resolve(Response.json(result));
  }
  return {
    requests,
    fetch: fetchImpl,
    get conflicts() { return conflicts; },
    rows: table => tables.get(table)[1],
    client: () => createServerClient('https://supabase.invalid', 'sb_secret_mock', undefined, fetchImpl),
  };
}
