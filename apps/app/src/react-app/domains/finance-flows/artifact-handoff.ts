import { openTargetFromWorkspaceFile, type OpenTarget } from "@/react-app/domains/session/artifacts/open-target";
import { getSidePanelSessionKey } from "@/react-app/domains/session/panel/side-panel-session";
import { usePanelTabStore } from "@/react-app/domains/session/panel/panel-tab-store";
import { useUiStateStore } from "@/react-app/shell/ui-state-store";

function cleanPath(value: string): string {
  return value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
}

export function workspaceArtifactTarget(path: string, workspaceRoot: string | undefined): OpenTarget | null {
  if (!path.trim() || !workspaceRoot?.trim()) return null;
  const root = cleanPath(workspaceRoot);
  const absolute = path.startsWith("/") || /^[A-Za-z]:\//.test(path)
    ? cleanPath(path)
    : `${root}/${cleanPath(path).replace(/^\.\//, "")}`;
  if (absolute !== root && !absolute.startsWith(`${root}/`)) return null;
  const relative = absolute === root ? "" : absolute.slice(root.length + 1);
  return relative ? openTargetFromWorkspaceFile(relative) : null;
}

export function openArtifactInPanel(sessionId: string | null | undefined, target: OpenTarget): void {
  const key = getSidePanelSessionKey(sessionId ?? null);
  usePanelTabStore.getState().openTab(key, {
    id: target.id,
    type: "artifact",
    label: target.name,
    preview: target.preview,
    target,
  });
  useUiStateStore.getState().setSidePanelState(key, "panel");
}
