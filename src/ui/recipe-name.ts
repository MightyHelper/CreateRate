export function potionMixName(id: string): string | undefined {
  const prefix = "create:potion_mixing/";
  const brewing = /^minecraft:brewing\/(regular|splash|lingering)\/(.+)$/.exec(id);
  if (!brewing && !id.startsWith(prefix)) return undefined;
  const [output, rest] = (brewing?.[2] ?? id.slice(prefix.length)).split("_from_");
  const name = (key: string) => key.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  if (!rest) return brewing ? `${name(brewing[1])} Potion: ${name(output)}` : undefined;
  const [input, reagent] = rest.split("_with_");
  const form = brewing && brewing[1] !== "regular" ? `${name(brewing[1])} ` : "";
  return `${form}${name(output)} from ${name(input)}${reagent ? ` with ${name(reagent)}` : ""}`;
}
