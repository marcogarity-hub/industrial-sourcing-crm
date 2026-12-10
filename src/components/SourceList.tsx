import { sourceLabel } from "../dossier";
import { type SourceLink } from "../models";

export function SourceList({ sources }: { sources: SourceLink[] }) {
  return <ul>{sources.filter(({ url }) => /^https:\/\//i.test(url)).map(({ id, url }) => <li key={url}>
    <a href={url} target="_blank" rel="noreferrer">{sourceLabel(id)}</a>
  </li>)}</ul>;
}
