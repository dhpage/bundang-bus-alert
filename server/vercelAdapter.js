function values(entries) {
  const multi = Object.create(null);
  for (const [key, value] of entries) {
    if (value != null) (multi[key] ??= []).push(...[value].flat().map(String));
  }
  return multi;
}

async function requestBody(req) {
  let body = req.body;
  if (body === undefined && req[Symbol.asyncIterator]) {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    body = Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  return typeof body === 'string' ? body : JSON.stringify(body) ?? '';
}

export async function toNetlifyEvent(req, name, url = new URL(req.url, 'https://localhost')) {
  const params = url.searchParams;
  params.delete('__endpoint');
  for (const [key, value] of Object.entries(req.query || {})) {
    if (key === '__endpoint' || key === 'path' || params.has(key)) continue;
    for (const item of [value].flat()) params.append(key, item);
  }
  const pairs = [];
  if (req.rawHeaders?.length) {
    for (let i = 0; i < req.rawHeaders.length; i += 2)
      pairs.push([req.rawHeaders[i].toLowerCase(), req.rawHeaders[i + 1]]);
  } else {
    for (const [key, value] of Object.entries(req.headers || {})) pairs.push([key.toLowerCase(), value]);
  }
  const multiValueHeaders = values(pairs);
  const headers = Object.fromEntries(Object.entries(multiValueHeaders).map(([k, v]) => [k, v.join(', ')]));
  const path = '/.netlify/functions/' + name;
  return {
    httpMethod: req.method.toUpperCase(), path, headers, multiValueHeaders,
    rawUrl: (headers['x-forwarded-proto'] || 'https') + '://' + (headers.host || url.host) + path + url.search,
    rawQuery: params.toString(), queryStringParameters: Object.fromEntries(params),
    multiValueQueryStringParameters: values(params), body: await requestBody(req), isBase64Encoded: false,
  };
}

export function createRouter(handlers) {
  return async (req, res) => {
    try {
      const url = new URL(req.url, 'https://localhost');
      const route = /^\/(?:api|\.netlify\/functions)\/([^/]+)\/?$/.exec(url.pathname)?.[1];
      const name = route === '[...path]' ? req.query?.__endpoint ?? url.searchParams.get('__endpoint') : route;
      if (typeof name !== 'string' || !Object.hasOwn(handlers, name)) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        return res.end('{"ok":false,"error":{"code":"NOT_FOUND"}}');
      }
      const event = await toNetlifyEvent(req, name, url);
      const response = await handlers[name](event, {});
      res.statusCode = response.statusCode;
      for (const group of [response.headers, response.multiValueHeaders])
        for (const [key, value] of Object.entries(group || {})) res.setHeader(key, value);
      return res.end(req.method === 'HEAD' || [204, 304].includes(res.statusCode) ? undefined :
        response.isBase64Encoded ? Buffer.from(response.body, 'base64') : response.body);
    } catch {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      return res.end('{"ok":false,"error":{"code":"INTERNAL_ERROR"}}');
    }
  };
}
