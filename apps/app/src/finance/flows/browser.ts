import type { FlowDefinition } from "./schema";

type DemoStep = {
  id: number;
  kind: "navigate" | "click" | "fill" | "select" | "key" | "extract" | "note";
  target?: { role?: string; name?: string; tag?: string };
  parameter?: string;
  field?: string;
  key?: string;
};

type Demo = { id: string; phase: string; tabId: string; steps: DemoStep[]; notice?: string };

export function browserDemoToFlow(input: {
  demo: Demo;
  id: string;
  name: string;
  createdAt?: string;
}): FlowDefinition {
  if (input.demo.phase !== "draft") throw new Error("Finish the browser demonstration before creating a flow.");
  const actions = input.demo.steps.filter((step) => step.kind !== "note");
  if (actions.length === 0) throw new Error("The demonstration has no actions.");
  const parameters = [...new Set(actions.flatMap((step) => step.parameter ? [step.parameter] : []))];
  return {
    schemaVersion: 1,
    id: input.id,
    name: input.name,
    version: 1,
    createdAt: input.createdAt ?? new Date().toISOString(),
    inputSlots: [
      { name: "startUrl", label: "Starting page", required: true },
      { name: "parameters", label: "Parameters JSON", description: parameters.join(", "), required: parameters.length > 0 },
    ],
    steps: [{
      id: "browser",
      op: "browser.run",
      description: "Replay the recorded browser workflow",
      input: {
        steps: actions.map(({ id, kind, target, parameter, field, key }) => ({ id, kind, ...(target ? { target } : {}), ...(parameter ? { parameter } : {}), ...(field ? { field } : {}), ...(key ? { key } : {}) })),
        startUrl: "{{inputs.startUrl}}",
        parametersJson: "{{inputs.parameters}}",
      },
    }],
    outputs: [{ name: "browser", from: "steps.browser" }],
  };
}
