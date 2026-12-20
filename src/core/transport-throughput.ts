import type { Plant, PlantConnection } from "../plant.ts";
import type { RateValue } from "../plant-analysis.ts";
import { itemsPerStack } from "./rate-units.ts";

type TransportLimit = {
  component: "Belt" | "Andesite funnel" | "Brass funnel" | "Mechanical pump";
  capacityPerMinute: number;
  rpm?: number;
};

export type ThroughputWarning =
  | (TransportLimit & { requiredChannels: number; availableChannels: number })
  | { component: "Spout"; capacityPerMinute: number; requiredSpouts: number }
  | { component: "Channel cap"; availableChannels: number };
export type FlowThroughput = { requiredChannels: number; channels: number; warnings?: ThroughputWarning[] };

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

function transportLimits(connection: PlantConnection, rpmByProcess: ReadonlyMap<string, number>): TransportLimit[] {
  // Transport speeds aren't modeled separately. Use the slower known adjacent process RPM.
  const fromRpm = rpmByProcess.get(connection.from.componentId);
  const toRpm = rpmByProcess.get(connection.to.componentId);
  const rpm = fromRpm === undefined ? toRpm ?? maxRotationSpeed : Math.min(fromRpm, toRpm ?? fromRpm);
  return connection.from.resource.type === "fluid"
    // PumpBlockEntity applies RPM as pressure; FluidNetwork truncates pressure / 2 to whole mB/tick (minimum 1).
    ? [{ component: "Mechanical pump", capacityPerMinute: rpm === 0 ? 0 : Math.max(1, Math.floor(rpm / 2)) * ticksPerMinute, rpm }]
    : [
        // BeltBlockEntity moves RPM / 480 blocks/tick; BeltInventory spaces stacks one block apart.
        { component: "Belt", capacityPerMinute: (rpm * ticksPerMinute / 480) * itemsPerStack(), rpm },
        { component: "Andesite funnel", capacityPerMinute: funnelTransfersPerMinute },
        { component: "Brass funnel", capacityPerMinute: funnelTransfersPerMinute * itemsPerStack() },
      ];
}

export function cappedFlowCapacity(connection: PlantConnection, rpmByProcess: ReadonlyMap<string, number>): number | undefined {
  if (connection.channels === undefined) return;
  return connection.channels * Math.min(...transportLimits(connection, rpmByProcess).map(({ capacityPerMinute }) => capacityPerMinute));
}

export function flowThroughput(connection: PlantConnection, rate: RateValue, rpmByProcess: ReadonlyMap<string, number>): FlowThroughput | undefined {
  if (rate.state === "conflict") return;
  const minimum = rate.state === "underconstrained" ? rate.minimum : rate.perMinute;
  const limits = transportLimits(connection, rpmByProcess).map((limit) => {
    const ratio = minimum === 0 ? 0 : minimum / limit.capacityPerMinute;
    const lower = Math.floor(ratio);
    const requiredChannels = Math.max(1, ratio - lower <= Number.EPSILON * 16 * ratio ? lower : Math.ceil(ratio));
    return { ...limit, requiredChannels };
  });
  const requiredChannels = Math.max(...limits.map((limit) => limit.requiredChannels));
  const channels = connection.channels ?? (Number.isFinite(requiredChannels) ? requiredChannels : 1);
  const warnings = limits.filter((limit) => limit.requiredChannels > channels)
    .map((limit) => ({ ...limit, availableChannels: channels }));
  return { requiredChannels, channels, ...(warnings.length ? { warnings } : {}) };
}

export function throughputWarningText(warning: ThroughputWarning, formatCapacity: (rate: number) => string): string {
  if (warning.component === "Channel cap") {
    const { availableChannels } = warning;
    return `Cannot honor the cap of ${availableChannels} channel${availableChannels === 1 ? "" : "s"} with the plant's rate constraints`;
  }
  if (warning.component === "Spout") {
    return `Spout limit: ${formatCapacity(warning.capacityPerMinute)} per spout — plan for at least ${warning.requiredSpouts} spouts`;
  }
  const { component, capacityPerMinute, rpm, requiredChannels, availableChannels } = warning;
  const problem = Number.isFinite(requiredChannels) ? `needs ${requiredChannels} channels, ${availableChannels} available` : "no throughput at this RPM";
  return `${component} limit: ${formatCapacity(capacityPerMinute)}${rpm === undefined ? "" : ` at ${rpm} RPM`} per channel — ${problem}`;
}
