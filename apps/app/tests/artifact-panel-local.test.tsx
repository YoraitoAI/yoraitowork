import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";

import type { OpenworkServerClient } from "../src/app/lib/openwork-server";
import { ArtifactPanel } from "../src/react-app/domains/session/artifacts/artifact-panel";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { PlatformProvider, createDefaultPlatform } from "../src/react-app/kernel/platform";

beforeAll(() => {
  GlobalRegistrator.register({ url: "https://web.example/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});

describe("artifact panel: finance files outside the workspace", () => {
  test("reads a local text artifact and presents it read-only", async () => {
    const calls: string[] = [];
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string) => {
        calls.push(command);
        if (command === "financeArtifactRead") return { kind: "text", data: "evidence: ok\n", contentType: "text/plain; charset=utf-8", updatedAt: 1 };
        return null;
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <PlatformProvider value={createDefaultPlatform()}>
              <TooltipProvider>
                <ArtifactPanel
                  sessionId="ses_local"
                  client={{} as OpenworkServerClient}
                  workspaceId="ws_local"
                  workspaceRoot="/tmp/workspace"
                  tab={{
                    id: "local:/tmp/evidence.json",
                    type: "artifact",
                    label: "evidence.json",
                    preview: "text",
                    target: {
                      id: "local:/tmp/evidence.json",
                      kind: "file",
                      value: "/tmp/evidence.json",
                      name: "evidence.json",
                      preview: "text",
                      confidence: 100,
                      reason: "finance output",
                      exists: true,
                      source: "local",
                    },
                  }}
                  onClose={() => undefined}
                />
              </TooltipProvider>
            </PlatformProvider>
          </QueryClientProvider>,
        );
      });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1200)); });
      expect(calls).toContain("financeArtifactRead");
      expect(container.textContent).toContain("evidence: ok");
      expect(container.textContent).toContain("read-only");
      expect(container.textContent).not.toContain("Edit");
      expect(container.querySelector('[aria-label="Show workspace files"]')).toBeNull();
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove();
      queryClient.clear();
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });

  test("reads a local workbook and opens it read-only", async () => {
    const workbook = new Uint8Array(readFileSync(new URL("../test-fixtures/bank-rec/gl-qbo-sep-2026.xlsx", import.meta.url)));
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string) => {
        if (command === "financeArtifactRead") return { kind: "binary", data: workbook, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", updatedAt: 1 };
        return null;
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <PlatformProvider value={createDefaultPlatform()}>
              <TooltipProvider>
                <ArtifactPanel
                  sessionId="ses_local"
                  client={{} as OpenworkServerClient}
                  workspaceId="ws_local"
                  workspaceRoot="/tmp/workspace"
                  tab={{
                    id: "local:/tmp/report.xlsx",
                    type: "artifact",
                    label: "report.xlsx",
                    preview: "sheet",
                    target: {
                      id: "local:/tmp/report.xlsx",
                      kind: "file",
                      value: "/tmp/report.xlsx",
                      name: "report.xlsx",
                      preview: "sheet",
                      confidence: 100,
                      reason: "finance output",
                      exists: true,
                      source: "local",
                    },
                  }}
                  onClose={() => undefined}
                />
              </TooltipProvider>
            </PlatformProvider>
          </QueryClientProvider>,
        );
      });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1500)); });
      expect(container.textContent).toContain("read-only");
      expect(container.textContent).not.toContain("Save");
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove();
      queryClient.clear();
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });
});
