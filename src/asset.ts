// The standalone studio embeds data URLs. The full station keeps its HTTP cache.
export function asset(path:string):string {
  const sources=(globalThis as {koenjiAssets?:Record<string,string>}).koenjiAssets
  return sources?.[path]??import.meta.env.BASE_URL+path
}
