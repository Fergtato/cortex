import { useFitRows, useRouter, useWidgetChrome, WidgetEmpty, WidgetHeader, WidgetSkeleton, type WidgetProps } from "@cortex/core";
import { Button } from "@cortex/ui";
import "./projects.css";
import { BASE, dueText, useProjects } from "./data";
import { colourVar, StageTrack } from "./parts";

/*
 * Projects on Home: what's under way, nearest deadline first, then the most
 * recently touched. Deployed projects are left out.
 */

export function ActiveProjectsWidget(_: WidgetProps) {
  const s = useProjects();
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  const open = s.projects
    .filter((p) => p.stage !== "deployed")
    .sort((a, b) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") || b.updatedAt.localeCompare(a.updatedAt));
  const rows = useFitRows(40, 36, open.length);
  if (!s.loaded) return <WidgetSkeleton />;
  const go = (path: string) => !preview && navigate(path);
  if (!open.length)
    return (
      <div className="pjw">
        <WidgetHeader title="Projects" to={BASE} />
        <WidgetEmpty
          icon="package"
          title="Nothing under way"
          hint="Projects you're planning or building show here."
          action={
            <Button size="sm" variant="secondary" icon="plus" onClick={() => go(BASE)}>
              Projects
            </Button>
          }
        />
      </div>
    );
  const shown = open.slice(0, rows);
  return (
    <div className="pjw">
      <WidgetHeader title="Projects" meta={open.length > shown.length ? `${open.length} open` : undefined} to={BASE} />
      <ul className="pjw__list">
        {shown.map((p) => {
          const due = dueText(p);
          const cat = p.categoryId ? s.catById.get(p.categoryId) : undefined;
          return (
            <li key={p.id}>
              <button type="button" className="pjw__row" onClick={() => go(`${BASE}/p/${p.id}`)}>
                <span className="pjw__dot" style={{ background: colourVar(cat?.colour) }} aria-hidden />
                <span className="pjw__name">{p.name}</span>
                {due && <span className={`pj-due pj-due--${due.tone}`}>{due.text}</span>}
                <StageTrack stage={p.stage} compact />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
