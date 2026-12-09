import { type SourceLink } from "../models";

export function CitationLinks({ links, refs }: { links: SourceLink[]; refs?: string[] | null }) {
  return <>{(refs ?? []).map((id) => {
    const source = links.find((link) => link.id === id);
    if (!source || !/^https:\/\//i.test(source.url)) return null;
    return <a className="citation" key={id} href={source.url} target="_blank" rel="noreferrer">{id}</a>;
  })}</>;
}

