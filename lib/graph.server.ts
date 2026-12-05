import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Graph } from "./graph";
import { typesetPageCopy } from './typography.mjs';

/**
 * Loads the graph. `GRAPH_URL` points at Google Cloud Storage in deployment;
 * without it the committed copy is used, so the repo runs with no credentials.
 * Next's fetch cache handles revalidation for the remote case.
 */
export async function loadGraph(): Promise<Graph> {
  const url = process.env.GRAPH_URL;
  if (url) {
    const res = await fetch(url, { next: { revalidate: 3600, tags: ['graph'] } });
    if (!res.ok) throw new Error(`GRAPH_URL responded ${res.status}`);
    const graph = (await res.json()) as Graph;
    graph.pages.forEach(typesetPageCopy);
    return graph;
  }
  const local = join(process.cwd(), 'content/graph.json');
  return JSON.parse(await readFile(local, 'utf8')) as Graph;
}
