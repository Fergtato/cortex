import { useState } from "react";
import { useRouter, type ModuleViewProps } from "@cortex/core";
import { Sidebar } from "@cortex/ui";
import "./projects.css";
import { STAGES } from "../shared/types";
import { BASE, isOverdue, useProjects } from "./data";
import { CategoryModal, colourVar } from "./parts";
import { ProjectsPage } from "./browse";
import { ProjectPage } from "./project";

export function ProjectsSidebar({ subpath }: ModuleViewProps) {
  const { navigate, search } = useRouter();
  const s = useProjects();
  const [making, setMaking] = useState(false);
  const p = new URLSearchParams(search);
  // On a project's page, its stage stays lit.
  const open = subpath.startsWith("/p/") ? s.byId.get(subpath.split("/")[2] ?? "") : undefined;
  const active = open ? `?stage=${open.stage}` : p.get("cat") ? `?cat=${p.get("cat")}` : p.get("stage") ? `?stage=${p.get("stage")}` : p.get("overdue") ? "?overdue=1" : "/";
  const overdue = s.projects.filter((x) => isOverdue(x)).length;
  const keep = (extra: string) => {
    // Keep the chosen view when moving between stages and categories.
    const view = p.get("view");
    return view ? `${extra}${extra.includes("?") ? "&" : "?"}view=${view}` : extra;
  };
  return (
    <>
      <Sidebar
        title="Projects"
        sections={[
          {
            items: [
              { id: "/", label: "All projects", icon: "package", count: s.projects.length || undefined },
              ...(overdue ? [{ id: "?overdue=1", label: "Overdue", icon: "clock" as const, count: overdue }] : []),
            ],
          },
          { label: "Stages", items: STAGES.map((st) => ({ id: `?stage=${st.id}`, label: st.label, icon: st.icon, count: s.projects.filter((x) => x.stage === st.id).length || undefined })) },
          {
            label: "Categories",
            items: s.categories.map((c) => ({ id: `?cat=${c.id}`, label: c.name, dot: colourVar(c.colour), count: s.projects.filter((x) => x.categoryId === c.id).length || undefined })),
            add: "New category",
            onAdd: () => setMaking(true),
          },
        ]}
        active={active}
        onSelect={(id) => navigate(id === "/" ? keep(BASE) : keep(`${BASE}${id}`))}
      />
      <CategoryModal open={making} onClose={() => setMaking(false)} onSaved={(c) => navigate(`${BASE}?cat=${c.id}`)} />
    </>
  );
}

export function ProjectsPageRouter({ subpath }: ModuleViewProps) {
  const parts = subpath.split("/").filter(Boolean);
  if (parts[0] === "p" && parts[1]) return <ProjectPage key={parts[1]} id={parts[1]} />;
  return <ProjectsPage />;
}
