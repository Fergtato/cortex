import { Icon } from "@cortex/ui";
import { availabilityLabel, availabilityOf, type Availability, type MediaType } from "../shared/types";
import { useImg } from "./components";
import { useProviders, useRegion } from "./data";
import { todayIso } from "./format";

/*
 * Streaming status: does a title stream anywhere in the person's region?
 * JustWatch data via TMDB, boiled down by `availabilityOf`. Wording stays
 * neutral ("Streaming on Netflix", "Not streaming in IE").
 */

/** The badge on the title page and the peek. */
export function StreamBadge({ mediaType, id, releaseDate, size = "md" }: { mediaType: MediaType; id: number; releaseDate: string; size?: "sm" | "md" }) {
  const region = useRegion();
  const q = useProviders(mediaType, id, region);
  const img = useImg();
  if (!region) return null;
  if (q.isPending) return <span className={`wl-stream wl-stream--${size} is-loading`} aria-hidden />;
  if (!q.data) return null;
  const a = availabilityOf(q.data);
  const unreleased = !a.stream.length && !!releaseDate && releaseDate > todayIso() && mediaType === "movie";
  const first = a.stream[0];
  const logo = first ? img(first.logoPath, "w92") : null;
  const label = unreleased ? "Not out yet" : availabilityLabel(a, region);
  const title = a.stream.length ? `${a.freeOnly ? "Free" : "Streaming"} in ${region}: ${a.stream.map((p) => p.name).join(", ")}` : a.rentOrBuy ? `Not on a streaming service in ${region}; rent or buy only` : `Not on a streaming service in ${region}`;
  return (
    <span className={`wl-stream wl-stream--${size}${a.stream.length ? " is-on" : " is-off"}`} title={title}>
      {logo ? <img src={logo} alt="" /> : <Icon name="tv" size={size === "sm" ? 12 : 14} />}
      <span>{label}</span>
      {!a.stream.length && a.rentOrBuy && !unreleased && <span className="wl-stream__extra">Rent or buy</span>}
    </span>
  );
}

/** The small corner mark on a library poster: the first service's logo, or a struck-out screen. */
export function StreamCorner({ a, region }: { a: Availability | undefined; region: string }) {
  const img = useImg();
  if (!a) return null;
  const first = a.stream[0];
  const logo = first ? img(first.logoPath, "w92") : null;
  const label = availabilityLabel(a, region);
  return (
    <span className={`wl-corner${first ? " is-on" : " is-off"}`} title={label} aria-label={label} role="img">
      {first ? logo ? <img src={logo} alt="" /> : <span>{first.name.slice(0, 2)}</span> : <Icon name="tv" size={12} />}
    </span>
  );
}
