import { useMemo, useState } from "react";
import { PageFrame, storedSrc, useRouter } from "@cortex/core";
import { Button, Icon, Segmented } from "@cortex/ui";
import { Favicon, longDate } from "./components";
import { BASE, useContent, useIndex } from "./data";
import { sanitize } from "./sanitize";

/* Reader view: a saved page's text, sanitised, set for reading. */

type Size = "s" | "m" | "l";
const SIZE_KEY = "cortex.bookmarks.readerSize";

export function ReaderPage({ id }: { id: string }) {
  const idx = useIndex();
  const item = idx.byId.get(id);
  const { navigate } = useRouter();
  const done = item?.copy?.status === "done" && item.copy.mode === "page";
  const content = useContent(id, !!done);
  const html = useMemo(() => (content.data ? sanitize(content.data.html) : ""), [content.data]);
  const [size, setSize] = useState<Size>(() => (localStorage.getItem(SIZE_KEY) as Size) || "m");
  const changeSize = (s: string) => {
    setSize(s as Size);
    localStorage.setItem(SIZE_KEY, s);
  };
  const minutes = content.data ? Math.max(1, Math.round(content.data.words / 230)) : 0;
  const hero = item?.image && !/<img/i.test(html.slice(0, 1500)) ? storedSrc(item.image) : undefined;

  return (
    <PageFrame
      crumbs={["Bookmarks", item?.title || "Reader"]}
      actions={
        <>
          <Segmented size="sm" aria-label="Text size" value={size} onChange={changeSize} options={[{ value: "s", label: "A−" }, { value: "m", label: "A" }, { value: "l", label: "A+" }]} />
          <Button size="sm" variant="ghost" icon="bookmark" onClick={() => navigate(`${BASE}?open=${id}`)}>
            Details
          </Button>
          {item?.url && (
            <a className="cx-btn cx-btn--secondary cx-btn--sm" href={item.url} target="_blank" rel="noopener noreferrer">
              <Icon name="arrow-up-right" size={14} />
              <span className="cx-btn__label">Original</span>
            </a>
          )}
        </>
      }
    >
      {!idx.loaded ? null : !item ? (
        <div className="bm-empty">
          <Icon name="bookmark" size={22} />
          <p>This bookmark isn't in your library any more.</p>
        </div>
      ) : !done ? (
        <div className="bm-empty">
          <Icon name="note" size={22} />
          <p>There's no saved copy of this page yet. Open the bookmark and choose Save page text.</p>
          <Button size="sm" onClick={() => navigate(`${BASE}?open=${id}`)}>Open bookmark</Button>
        </div>
      ) : (
        <article className={`bm-reader bm-reader--${size}`}>
          <header className="bm-reader__head">
            <a className="bm-reader__site" href={item.url} target="_blank" rel="noopener noreferrer">
              <Favicon src={item.favicon} host={item.host} size={16} />
              {item.site || item.host}
            </a>
            <h1>{item.title}</h1>
            <p className="bm-reader__byline">{[item.author && `By ${item.author}`, item.publishedAt && longDate(item.publishedAt), minutes && `${minutes} min read`].filter(Boolean).join(" · ")}</p>
          </header>
          {hero && <img className="bm-reader__hero" src={hero} alt="" />}
          {content.isPending ? (
            <div className="bm-reader__loading">
              {[92, 100, 84, 96, 70].map((w, i) => (
                <span key={i} className="bm-skel" style={{ width: `${w}%`, height: 14 }} />
              ))}
            </div>
          ) : content.isError ? (
            <p className="bm-error">Couldn't load the saved copy.</p>
          ) : (
            <div className="bm-reader__body" dangerouslySetInnerHTML={{ __html: html }} />
          )}
          <footer className="bm-reader__foot">Saved {longDate(content.data?.createdAt ?? item.copy?.at)} from {item.host}.</footer>
        </article>
      )}
    </PageFrame>
  );
}
