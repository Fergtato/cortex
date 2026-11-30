import { PageFrame, type CortexModule } from "@cortex/core";
import { Badge, Icon, type IconName } from "@cortex/ui";

/*
 * Apps that aren't built yet. Each is a real rail entry (so it can be
 * switched off and reordered in Settings → Apps) with one "Coming soon"
 * page. When an app is built, replace its entry here with its module.
 */

interface Placeholder {
  id: string;
  name: string;
  icon: IconName;
  summary: string;
  planned: string[];
}

const PLACEHOLDERS: Placeholder[] = [
  {
    id: "health",
    name: "Health",
    icon: "pulse",
    summary: "Health and fitness in one place.",
    planned: ["Workouts and exercise logs", "Calories and meals", "Medical records, appointments and medication"],
  },
  {
    id: "bookmarks",
    name: "Bookmarks",
    icon: "bookmark",
    summary: "A local library of everything you save from the web.",
    planned: ["Website links, Pinterest pins, Instagram posts, TikToks and more", "Collections to sort them into", "Tags and labels"],
  },
  {
    id: "flows",
    name: "Flows",
    icon: "flow",
    summary: "Automations that connect your Cortex apps.",
    planned: ["If this, then that rules", "Node-based flows for anything more involved", "Triggers and data from every app (a film released, an episode watched, a meal cooked, a list item done)"],
  },
  {
    id: "outfits",
    name: "Outfits",
    icon: "shirt",
    summary: "Your wardrobe and the outfits you make from it.",
    planned: ["Every item of clothing you own", "Build and save outfits", "Plan what to wear"],
  },
  {
    id: "music",
    name: "Music",
    icon: "music",
    summary: "A music tracker, like Watchlist and Books.",
    planned: ["Albums and artists you want to hear, are listening to and have heard", "Ratings and listening history", "New releases from artists you follow"],
  },
];

function ComingSoon({ app }: { app: Placeholder }) {
  return (
    <PageFrame crumbs={[app.name]}>
      <div className="cx-soon">
        <span className="cx-soon__icon" aria-hidden>
          <Icon name={app.icon} size={28} />
        </span>
        <Badge>Coming soon</Badge>
        <h1 className="cx-soon__title">{app.name}</h1>
        <p className="cx-soon__summary">{app.summary}</p>
        <div className="cx-soon__plan">
          <span className="cx-label">Planned</span>
          <ul>
            {app.planned.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
        <p className="cx-soon__note">You can switch this app off in Settings → Apps until it's ready.</p>
      </div>
    </PageFrame>
  );
}

export const PLACEHOLDER_MODULES: CortexModule[] = PLACEHOLDERS.map((app) => ({
  id: app.id,
  name: app.name,
  icon: app.icon,
  comingSoon: true,
  Page: () => <ComingSoon app={app} />,
}));
