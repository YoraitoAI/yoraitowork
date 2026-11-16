import { openTargetFromLocalFile, openTargetFromUrl, type OpenTarget } from "@/react-app/domains/session/artifacts/open-target";
import { desktopBridge } from "@/app/lib/desktop";
import { getSidePanelSessionKey } from "@/react-app/domains/session/panel/side-panel-session";
import { usePanelTabStore } from "@/react-app/domains/session/panel/panel-tab-store";
import { useUiStateStore } from "@/react-app/shell/ui-state-store";

function cleanPath(value: string): string {
  return value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
}

export function financeArtifactTarget(path: string, workspaceRoot: string | undefined): OpenTarget | null {
  const value = path.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return openTargetFromUrl(value);
  const absolute = value.startsWith("/") || /^[A-Za-z]:\//.test(value)
    ? cleanPath(value)
    : workspaceRoot?.trim()
      ? `${cleanPath(workspaceRoot)}/${cleanPath(value).replace(/^\.\//, "")}`
      : "";
  return absolute ? openTargetFromLocalFile(absolute) : null;
}

export async function openArtifactInPanel(sessionId: string | null | undefined, target: OpenTarget): Promise<void> {
  const key = getSidePanelSessionKey(sessionId ?? null);
  if (target.kind === "url") {
    void window.__OPENWORK_ELECTRON__?.browser?.createTab?.(target.value, key);
    useUiStateStore.getState().setSidePanelState(key, "panel");
    return;
  }
  if (target.source === "local") {
    try {
      const info = await desktopBridge.financeArtifactStat(target.value);
      if (!info.exists || !info.isFile) {
        await desktopBridge.financeFlowRevealArtifact(target.value);
        return;
      }
    } catch {
      await desktopBridge.financeFlowRevealArtifact(target.value);
      return;
    }
  }
  usePanelTabStore.getState().openTab(key, {
    id: target.id,
    type: "artifact",
    label: target.name,
    preview: target.preview,
    target,
  });
  useUiStateStore.getState().setSidePanelState(key, "panel");
}
