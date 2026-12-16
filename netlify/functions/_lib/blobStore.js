import { getStore, connectLambda } from '@netlify/blobs';

const consistencyByStore = new WeakMap();
export function createBlobStore(name) {
  const encoded = globalThis.netlifyBlobsContext || process.env.NETLIFY_BLOBS_CONTEXT;
  let context = {};
  try { context = JSON.parse(Buffer.from(encoded || '', 'base64').toString('utf8')); } catch { /* SDK reports invalid context */ }
  const strong = !context.edgeURL || Boolean(context.uncachedEdgeURL);
  const store = getStore({ name, consistency: strong ? 'strong' : 'eventual' });
  consistencyByStore.set(store, strong);
  return store;
}
export const readOptions = store => consistencyByStore.get(store) === false ? {} : { consistency: 'strong' };
export function connectBlobLambda(event, name) {
  if (!event?.blobs) return null;
  // connectLambda writes process-global context. Capture a configured store while
  // it is installed, then restore the previous context for the next invocation.
  const previous = process.env.NETLIFY_BLOBS_CONTEXT;
  try {
    connectLambda(event);
    return createBlobStore(name);
  } finally {
    if (previous === undefined) delete process.env.NETLIFY_BLOBS_CONTEXT;
    else process.env.NETLIFY_BLOBS_CONTEXT = previous;
  }
}
