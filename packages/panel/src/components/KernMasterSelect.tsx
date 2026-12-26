import { sortedStyles } from "@ductus/font-engine";
import React from "react";
import { chooseKernMaster, useKernMaster } from "../lib/kern-master";
import { useStudio } from "../state/project-store";
import { MenuSelect } from "./MenuSelect";

/** Chooses the master that is kerned. A font with a single one has nothing to choose. */
export function KernMasterSelect({ className, direction, width }: { className?: string; direction?: "up" | "down"; width?: number | string }) {
  const { project } = useStudio().state;
  const { masterId } = useKernMaster(project);
  if (project.masters.length < 2) return null;
  return (
    <div className={className} title="Master to Kern">
      <MenuSelect
        className="ai-menu-select--char"
        width={width ?? "100%"}
        direction={direction}
        value={masterId}
        options={sortedStyles(project.masters).map(({ id, name }) => ({ value: id, label: name || id }))}
        onChange={chooseKernMaster}
      />
    </div>
  );
}
