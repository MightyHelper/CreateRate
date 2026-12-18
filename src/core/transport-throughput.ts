import type { Plant, PlantConnection } from "../plant.ts";
import type { RateValue } from "../plant-analysis.ts";
import { itemsPerStack } from "./rate-units.ts";

export type ThroughputWarning = {
  component: "Belt" | "Andesite funnel" | "Brass funnel" | "Mechanical pump";
  capacityPerMinute: number;
  rpm?: number;
};

const ticksPerMinute = 20 * 60;
// Create mc1.20.1-6.0.8: CKinetics default maximum when no endpoint sets an RPM.
const maxRotationSpeed = 256;
// CLogistics and FunnelBlockEntity: eight cooldown ticks, then extract on the next tick.
const funnelTransfersPerMinute = ticksPerMinute / (8 + 1);

export function transportRpmByProcess(plant: Plant): Map<string, number> {
  const rpmByProcess = new Map<string, number>();
  for (const constraint of plant.constraints) {
    const { target } = constraint;
    if (target.kind !== "rpm" || constraint.kind !== "bound" || constraint.relation !== "equals") continue;
    rpmByProcess.set(target.componentId, constraint.value);
  }
  return rpmByProcess;
}

export function throughputWarnings(connection: PlantConnection, rate: RateValue, rpmByProcess: ReadonlyMap<string, number>): ThroughputWarning[] {
  if (rate.state === "conflict") return [];
  const required = rate.state === "underconstrained" ? rate.minimum : rate.perMinute;
  // Transport speeds aren't modeled separately. Use the slower known adjacent process RPM.
  const fromRpm = rpmByProcess.get(connection.from.componentId);
  const toRpm = rpmByProcess.get(connection.to.componentId);
  const rpm = fromRpm === undefined ? toRpm ?? maxRotationSpeed : Math.min(fromRpm, toRpm ?? fromRpm);
  const limits: ThroughputWarning[] = connection.from.resource.type === "fluid"
    // PumpBlockEntity applies RPM as pressure; FluidNetwork truncates pressure / 2 to whole mB/tick (minimum 1).
    ? [{ component: "Mechanical pump", capacityPerMinute: rpm === 0 ? 0 : Math.max(1, Math.floor(rpm / 2)) * ticksPerMinute, rpm }]
    : [
        // BeltBlockEntity moves RPM / 480 blocks/tick; BeltInventory spaces stacks one block apart.
        { component: "Belt", capacityPerMinute: (rpm * ticksPerMinute / 480) * itemsPerStack(), rpm },
        { component: "Andesite funnel", capacityPerMinute: funnelTransfersPerMinute },
        { component: "Brass funnel", capacityPerMinute: funnelTransfersPerMinute * itemsPerStack() },
      ];
  return limits.filter(({ capacityPerMinute }) =>
    required - capacityPerMinute > Number.EPSILON * 16 * Math.max(required, capacityPerMinute));
}

export function throughputWarningText({ component, capacityPerMinute, rpm }: ThroughputWarning, formatCapacity: (rate: number) => string): string {
  return `${component} limit: ${formatCapacity(capacityPerMinute)}${rpm === undefined ? "" : ` at ${rpm} RPM`}`;
}
