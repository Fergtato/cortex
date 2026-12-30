import { useMemo, useState } from "react";
import { useRouter } from "@cortex/core";
import { dateLocale, Badge, Button, Icon, Segmented } from "hexium";
import { STATUS_LABELS, type CrewCredit, type MediaSummary, type PersonCredit } from "../shared/types";
import { MediaRow, titlePath, useImg, year } from "./components";
import { useEntryMap, usePerson } from "./data";
import { Frame } from "./views";

/*
 * A person's page: who they are, where you've seen them, what they're best
 * known for, and their full filmography (acting, then behind the camera).
 */

const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(dateLocale(), { day: "numeric", month: "long", year: "numeric" });
const ageBetween = (from: string, to?: string | null) => Math.floor(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / (365.25 * 86_400_000));
const GENDER = ["", "Female", "Male", "Non-binary"];
const SOCIAL_LABEL = { instagram: "Instagram", x: "X", tiktok: "TikTok", facebook: "Facebook", youtube: "YouTube" } as const;

export function PersonPage({ id }: { id: number }) {
  const q = usePerson(id);
  const p = q.data;
  const img = useImg();
  const entries = useEntryMap();
  const [bioOpen, setBioOpen] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);

  if (q.isError) return <Frame crumbs={["Watchlist", "People"]} title="Couldn't load this person" subtitle={String(q.error)}>{null}</Frame>;
  if (!p) return <Frame crumbs={["Watchlist", "People"]}>{<div className="wl-detail-skeleton" />}</Frame>;

  // Seen = watched or watching; titles only on the watchlist count as "known for".
  const statusOf = (c: { mediaType: string; id: number }) => entries.get(`${c.mediaType}:${c.id}`)?.status;
  const seen = p.credits.filter((c) => { const s = statusOf(c); return !!s && s !== "watchlist"; });
  const queued = p.credits.filter((c) => statusOf(c) === "watchlist");
  const knownFor = [...queued, ...p.knownFor.filter((k) => !queued.some((q) => q.mediaType === k.mediaType && q.id === k.id))];
  const movies = p.credits.filter((c) => c.mediaType === "movie").length;
  const shows = p.credits.filter((c) => c.mediaType === "tv").length;
  const years = [...p.credits, ...p.crew].map((c) => Number(year(c.releaseDate))).filter((y) => y > 1800);
  const active = years.length ? `${Math.min(...years)}–${p.deathday ? year(p.deathday) : Math.max(...years) > new Date().getFullYear() ? "now" : Math.max(...years)}` : null;
  const bioLong = p.biography.length > 700;
  const main = photo ?? p.profilePath;

  return (
    <Frame crumbs={["Watchlist", "People", p.name]}>
      <section className="wl-personpage">
        <div className="wl-personpage__photo">{img(main, "w500") ? <img src={img(main, "w500")!} alt="" /> : <Icon name="user" size={40} />}</div>
        <div className="wl-personpage__info">
          <span className="cx-label">{p.knownForDepartment || "Person"}</span>
          <h1 className="wl-detail__title">{p.name}</h1>
          <dl className="wl-personpage__facts">
            {p.birthday && (
              <>
                <dt>Born</dt>
                <dd>
                  {fmtDate(p.birthday)}
                  {!p.deathday && ` · age ${ageBetween(p.birthday)}`}
                  {p.placeOfBirth && <span className="wl-muted"> · {p.placeOfBirth}</span>}
                </dd>
              </>
            )}
            {p.deathday && (
              <>
                <dt>Died</dt>
                <dd>
                  {fmtDate(p.deathday)}
                  {p.birthday && ` · aged ${ageBetween(p.birthday, p.deathday)}`}
                </dd>
              </>
            )}
            {!p.birthday && p.placeOfBirth && (
              <>
                <dt>From</dt>
                <dd>{p.placeOfBirth}</dd>
              </>
            )}
            {GENDER[p.gender] && (
              <>
                <dt>Gender</dt>
                <dd>{GENDER[p.gender]}</dd>
              </>
            )}
            {active && (
              <>
                <dt>Active</dt>
                <dd>{active}</dd>
              </>
            )}
            {p.alsoKnownAs.length > 0 && (
              <>
                <dt>Also known as</dt>
                <dd>{p.alsoKnownAs.slice(0, 4).join(" · ")}</dd>
              </>
            )}
          </dl>
          <div className="wl-personpage__stats">
            <Stat n={movies} label={movies === 1 ? "movie" : "movies"} />
            <Stat n={shows} label={shows === 1 ? "TV show" : "TV shows"} />
            {p.crew.length > 0 && <Stat n={p.crew.length} label="crew credits" />}
            <Stat n={seen.length} label="in your library" />
          </div>
          {p.biography ? (
            <div className="wl-personpage__bio">
              <p className={bioLong && !bioOpen ? "is-clamped" : ""}>{p.biography}</p>
              {bioLong && (
                <Button size="sm" variant="ghost" iconRight={bioOpen ? "arrow-up" : "chevron-down"} onClick={() => setBioOpen((o) => !o)}>
                  {bioOpen ? "Show less" : "Read more"}
                </Button>
              )}
            </div>
          ) : (
            <p className="wl-muted">No biography on TMDB yet.</p>
          )}
          <div className="wl-links">
            {p.imdbId && (
              <a className="cx-btn cx-btn--ghost cx-btn--sm" href={`https://www.imdb.com/name/${p.imdbId}/`} target="_blank" rel="noreferrer">
                <Icon name="arrow-up-right" size={14} /> IMDb
              </a>
            )}
            <a className="cx-btn cx-btn--ghost cx-btn--sm" href={`https://www.themoviedb.org/person/${p.id}`} target="_blank" rel="noreferrer">
              <Icon name="arrow-up-right" size={14} /> TMDB
            </a>
            {p.homepage && (
              <a className="cx-btn cx-btn--ghost cx-btn--sm" href={p.homepage} target="_blank" rel="noreferrer">
                <Icon name="link" size={14} /> Website
              </a>
            )}
            {p.socials.map((s) => (
              <a key={s.kind} className="cx-btn cx-btn--ghost cx-btn--sm" href={s.url} target="_blank" rel="noreferrer">
                <Icon name="arrow-up-right" size={14} /> {SOCIAL_LABEL[s.kind]}
              </a>
            ))}
          </div>
        </div>
      </section>

      {p.photos.length > 0 && (
        <section className="wl-row">
          <header className="wl-row__head">
            <h2 className="cx-label">Photos</h2>
          </header>
          <div className="wl-photos">
            {[p.profilePath, ...p.photos].filter((x): x is string => !!x).map((ph) => (
              <button key={ph} type="button" className={`wl-photos__item${ph === main ? " is-on" : ""}`} aria-label="Show this photo" aria-pressed={ph === main} onClick={() => setPhoto(ph)}>
                <img src={img(ph, "w185")!} alt="" loading="lazy" />
              </button>
            ))}
          </div>
        </section>
      )}

      {seen.length > 0 && <MediaRow title={`You've seen them in · ${seen.length}`} items={seen} keepWatched />}
      {knownFor.length > 0 && <MediaRow title="Known for" items={knownFor} keepWatched />}
      {p.credits.length > 0 && <Filmography credits={p.credits} />}
      {p.crew.length > 0 && <CrewList crew={p.crew} />}
    </Frame>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <span className="wl-personpage__stat">
      <strong>{n.toLocaleString()}</strong>
      <span className="wl-muted">{label}</span>
    </span>
  );
}

const PAGE = 40;

function Filmography({ credits }: { credits: PersonCredit[] }) {
  const [kind, setKind] = useState<"all" | "movie" | "tv">("all");
  const [all, setAll] = useState(false);
  const rows = useMemo(() => credits.filter((c) => kind === "all" || c.mediaType === kind), [credits, kind]);
  const shown = all ? rows : rows.slice(0, PAGE);
  return (
    <section className="wl-panel">
      <header className="wl-row__head">
        <h2 className="cx-label">Acting · {rows.length}</h2>
        <Segmented
          size="sm"
          fold="always" aria-label="Credit type"
          options={[
            { value: "all", label: "All" },
            { value: "movie", label: "Movies" },
            { value: "tv", label: "TV" },
          ]}
          value={kind}
          onChange={(v) => setKind(v as typeof kind)}
        />
      </header>
      <CreditTable rows={shown.map((c) => ({ ...c, role: c.character ? (c.episodeCount ? `${c.character} · ${c.episodeCount} ep${c.episodeCount === 1 ? "" : "s"}` : c.character) : c.episodeCount ? `${c.episodeCount} episodes` : "" }))} />
      {rows.length > PAGE && (
        <div>
          <Button size="sm" variant="ghost" iconRight={all ? "arrow-up" : "chevron-down"} onClick={() => setAll((a) => !a)}>
            {all ? "Show less" : `Show all ${rows.length}`}
          </Button>
        </div>
      )}
    </section>
  );
}

function CrewList({ crew }: { crew: CrewCredit[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? crew : crew.slice(0, PAGE);
  return (
    <section className="wl-panel">
      <header className="wl-row__head">
        <h2 className="cx-label">Behind the camera · {crew.length}</h2>
      </header>
      <CreditTable rows={shown.map((c) => ({ ...c, role: c.job }))} />
      {crew.length > PAGE && (
        <div>
          <Button size="sm" variant="ghost" iconRight={all ? "arrow-up" : "chevron-down"} onClick={() => setAll((a) => !a)}>
            {all ? "Show less" : `Show all ${crew.length}`}
          </Button>
        </div>
      )}
    </section>
  );
}

/** Year · title · role · type · rating · your status. Titles open their page. */
function CreditTable({ rows }: { rows: (MediaSummary & { role: string })[] }) {
  const { navigate } = useRouter();
  const entries = useEntryMap();
  return (
    <ul className="wl-credits">
      {rows.map((c, i) => {
        const entry = entries.get(`${c.mediaType}:${c.id}`);
        const y = year(c.releaseDate);
        const prevYear = i > 0 ? year(rows[i - 1].releaseDate) : null;
        return (
          <li key={`${c.mediaType}:${c.id}`} className={prevYear !== null && prevYear !== y ? "is-newyear" : ""}>
            <span className="wl-credits__year">{y !== prevYear ? y || "TBA" : ""}</span>
            <button type="button" className="wl-credits__title" onClick={() => navigate(titlePath(c))}>
              {c.title}
            </button>
            <span className="wl-credits__role wl-muted">{c.role}</span>
            <span className="wl-credits__type wl-muted wl-small">{c.mediaType === "movie" ? "Movie" : "TV"}</span>
            <span className="wl-credits__rating wl-small">{c.rating > 0 && c.voteCount >= 20 ? `★ ${c.rating.toFixed(1)}` : ""}</span>
            <span className="wl-credits__status">{entry && <Badge tone={entry.status === "completed" ? "positive" : entry.status === "watching" ? "accent" : "neutral"}>{STATUS_LABELS[entry.status]}</Badge>}</span>
          </li>
        );
      })}
    </ul>
  );
}
