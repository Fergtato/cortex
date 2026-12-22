import { useRouter, useWidgetChrome, WidgetEmpty, WidgetHeader, WidgetSkeleton, type WidgetProps } from "@cortex/core";
import { Button } from "@cortex/ui";
import "./outfits.css";
import { BASE, OutfitPicture } from "./components";
import { dayPhrase, today, useCloset, useOutfitActions } from "./data";

/*
 * Outfits on Home: what you planned to wear today, with "Wore it". With
 * nothing planned, the outfit you wore last and a way to plan.
 */

export function TodayWidget(_: WidgetProps) {
  const closet = useCloset();
  const act = useOutfitActions();
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  if (!closet.loaded) return <WidgetSkeleton />;
  const t = today();
  const plan = closet.plans.find((p) => p.date === t && p.outfitId && closet.outfitById.has(p.outfitId));
  const outfit = plan?.outfitId ? closet.outfitById.get(plan.outfitId) : undefined;
  const worn = closet.wears.find((w) => w.date === t && w.outfitId === outfit?.id);
  const last = closet.wears.find((w) => w.outfitId && closet.outfitById.has(w.outfitId));
  const lastOutfit = last?.outfitId ? closet.outfitById.get(last.outfitId) : undefined;
  const go = (path: string) => !preview && navigate(path);

  if (!outfit)
    return (
      <div className="ofw">
        <WidgetHeader title="Today's outfit" to={`${BASE}/plan`} />
        <WidgetEmpty
          icon="shirt"
          title="Nothing planned for today"
          hint={lastOutfit ? `Last outfit: ${lastOutfit.name}, ${dayPhrase(last!.date)}.` : "Plan outfits for the days ahead in Outfits."}
          action={
            <Button size="sm" variant="secondary" icon="calendar" onClick={() => go(`${BASE}/plan`)}>
              Plan
            </Button>
          }
        />
      </div>
    );

  return (
    <div className="ofw">
      <WidgetHeader title="Today's outfit" to={`${BASE}/plan`} />
      <button type="button" className="ofw__pic" onClick={() => go(`${BASE}/o/${outfit.id}`)} aria-label={`Open ${outfit.name}`}>
        <OutfitPicture outfit={outfit} items={closet.itemById} />
      </button>
      <div className="ofw__foot">
        <span className="ofw__name">
          {outfit.name}
          {plan?.note && <span className="ofw__note">{plan.note}</span>}
        </span>
        {worn ? (
          <span className="ofw__done">Worn</span>
        ) : (
          <Button size="sm" variant="secondary" icon="check" disabled={preview} onClick={() => plan && void act.wearPlan(plan.id)}>
            Wore it
          </Button>
        )}
      </div>
    </div>
  );
}
